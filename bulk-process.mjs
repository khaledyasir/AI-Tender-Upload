import 'dotenv/config';
import fs from 'fs/promises';
import fssync from 'fs';
import path from 'path';
import Anthropic from '@anthropic-ai/sdk';
import sql from 'mssql/msnodesqlv8.js';

/*
 * Dev helper: run every image in ./tables through Claude and insert the
 * extracted tenders into the (rebuilt) schema. Images are also copied into
 * data/<countryCode>/tenders/ so the attachment column points at a real file.
 */

const COUNTRY = process.env.BULK_COUNTRY || 'JO';
const anthropic = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY });
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5';

const TENDER_STATUSES = ['New', 'Retendering', 'Modified', 'Extended', 'Cancelled'];
const NOTICE_TYPES = [
    'عطاء', 'مناقصة', 'استدراج عروض اسعار', 'تأهيل مسبق', 'التعبير عن الاهتمام',
    'اشعار معلومات مسبق', 'فرصة استثمارية', 'مزاد علني', 'طلب تقديم مقترح',
    'اشعار نية الارساء', 'اشعار بالارساء', 'اشعار الالغاء', 'اشعار اختبار السوق',
    'شراء خدمات', 'توقعات المشتريات', 'اشعار التوريد', 'طلب عرض سعر',
    'طلب ابداء اهتمام', 'طلب تقديم تطبيقات',
];
const todayISO = () => new Date().toISOString().split('T')[0];

const dbConfig = {
    connectionString: 'Driver={ODBC Driver 17 for SQL Server};Server=localhost;Database=TenderJoDB;Trusted_Connection=yes;'
};

const prompt = (currentDate) => `Extract every tender notice from this image. Output ONLY valid JSON:
{ "tenders": [ { "tenderNumber": "", "tndrNameEn": "", "tndrNameAr": "", "publishDate": "${currentDate}", "deadline": "", "tenderPrice": "", "tenderStatus": "New", "noticeType": "", "entity": "", "descriptionEn": "", "descriptionAr": "", "bidBond": "", "qualifications": "", "submissionLocation": "", "confidence": 0 } ] }
Keep Arabic for *Ar fields, translate to English for *En fields.
tenderStatus one of: ${TENDER_STATUSES.join(', ')}.
noticeType one of: ${NOTICE_TYPES.join(' | ')} (else "عطاء").
If no publish date is visible use "${currentDate}". Return NOTHING but the JSON.`;

async function resolveEntity(pool, name) {
    if (!name) return null;
    const found = await pool.request().input('n', sql.NVarChar(300), name)
        .query('SELECT id FROM entities WHERE name_en = @n OR name_ar = @n');
    if (found.recordset.length) return found.recordset[0].id;
    const ins = await pool.request()
        .input('en', sql.NVarChar(300), name)
        .input('ar', sql.NVarChar(300), name)
        .input('region', sql.NVarChar(10), COUNTRY)
        .query('INSERT INTO entities (name_en, name_ar, region) OUTPUT INSERTED.id VALUES (@en, @ar, @region)');
    return ins.recordset[0].id;
}

async function processImage(imagePath, pool, sourceId) {
    const buffer = await fs.readFile(imagePath);
    const currentDate = todayISO();

    const countryDir = path.join(process.cwd(), 'data', COUNTRY, 'tenders');
    fssync.mkdirSync(countryDir, { recursive: true });
    const fileName = `${Date.now()}_${path.basename(imagePath)}`;
    await fs.writeFile(path.join(countryDir, fileName), buffer);
    const attachment = `/data/${COUNTRY}/tenders/${fileName}`;

    const claude = await anthropic.messages.create({
        model: CLAUDE_MODEL,
        max_tokens: 4096,
        messages: [{
            role: 'user',
            content: [
                { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: buffer.toString('base64') } },
                { type: 'text', text: prompt(currentDate) },
            ],
        }],
    });
    const responseText = claude.content.find(c => c.type === 'text')?.text || '';
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('Claude did not return JSON');
    const data = JSON.parse(jsonMatch[0]);

    for (const t of data.tenders || []) {
        const entityId = await resolveEntity(pool, t.entity);
        await pool.request()
            .input('tender_number', sql.NVarChar(100), t.tenderNumber || '')
            .input('tndr_name_en', sql.NVarChar(500), t.tndrNameEn || '')
            .input('tndr_name_ar', sql.NVarChar(500), t.tndrNameAr || '')
            .input('country_code', sql.NVarChar(10), COUNTRY)
            .input('entity_id', sql.Int, entityId)
            .input('source_id', sql.Int, sourceId)
            .input('publish_date', sql.NVarChar(50), (t.publishDate || '').trim() || currentDate)
            .input('deadline', sql.NVarChar(50), t.deadline || '')
            .input('tender_price', sql.NVarChar(100), t.tenderPrice || '')
            .input('tender_status', sql.NVarChar(30), TENDER_STATUSES.includes(t.tenderStatus) ? t.tenderStatus : 'New')
            .input('notice_type', sql.NVarChar(120), t.noticeType || 'عطاء')
            .input('review_state', sql.NVarChar(20), 'Review')
            .input('attachment', sql.NVarChar(500), attachment)
            .input('confidence', sql.Float, Number(t.confidence) || 0)
            .input('bid_bond', sql.NVarChar(100), t.bidBond || '')
            .input('qualifications', sql.NVarChar(sql.MAX), t.qualifications || '')
            .input('submission_location', sql.NVarChar(500), t.submissionLocation || '')
            .input('description_en', sql.NVarChar(sql.MAX), t.descriptionEn || '')
            .input('description_ar', sql.NVarChar(sql.MAX), t.descriptionAr || '')
            .query(`INSERT INTO tenders (
                tender_number, tndr_name_en, tndr_name_ar, country_code, entity_id, source_id,
                publish_date, deadline, tender_price, tender_status, notice_type, review_state,
                attachment, confidence, bid_bond, qualifications, submission_location, description_en, description_ar
            ) VALUES (
                @tender_number, @tndr_name_en, @tndr_name_ar, @country_code, @entity_id, @source_id,
                @publish_date, @deadline, @tender_price, @tender_status, @notice_type, @review_state,
                @attachment, @confidence, @bid_bond, @qualifications, @submission_location, @description_en, @description_ar
            )`);
        console.log(`  + ${t.tndrNameEn || t.tndrNameAr || '(untitled)'}`);
    }
}

async function main() {
    const pool = await new sql.ConnectionPool(dbConfig).connect();
    const src = await pool.request().input('region', sql.NVarChar(10), COUNTRY)
        .query('SELECT TOP 1 id FROM sources WHERE region = @region ORDER BY id');
    const sourceId = src.recordset[0]?.id ?? null;

    const tablesDir = path.join(process.cwd(), 'tables');
    const files = (await fs.readdir(tablesDir)).filter(f => /\.(jpe?g|png|webp)$/i.test(f));
    for (const file of files) {
        console.log(`Processing ${file}`);
        try {
            await processImage(path.join(tablesDir, file), pool, sourceId);
        } catch (err) {
            console.error(`  failed: ${err.message}`);
        }
    }
    console.log('Done.');
    process.exit(0);
}

main().catch(err => { console.error(err); process.exit(1); });
