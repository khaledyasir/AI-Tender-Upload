import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FolderTree, Check, X, Search } from "lucide-react";

/* ─── Types ──────────────────────────────────────────────────────────────────── */
export type SubCategory  = { id: number; nameEn: string; nameAr: string };
export type ParentCategory = { id: number; nameEn: string; nameAr: string; subs: SubCategory[] };

/* ─── Full Category Tree (28 parents, 264 subs) ──────────────────────────────── */
export const categoryTree: ParentCategory[] = [
  {
    id: 35, nameEn: "Consultancy Services", nameAr: "الدراسات والاستشارات",
    subs: [
      { id: 255, nameEn: "Planning and Project Management", nameAr: "التخطيط وادارة المشاريع" },
      { id: 45,  nameEn: "Engineering Consultant", nameAr: "الانشطة المعمارية والهندسية والخدمات الاستشارية" },
      { id: 46,  nameEn: "Cadastral and Geological", nameAr: "الاعمال المساحية والجيولوجية" },
      { id: 272, nameEn: "Community Based Field Projects", nameAr: "المشاريع الميدانية المجتمعية" },
      { id: 48,  nameEn: "General Consultation", nameAr: "دراسات واستشارات عامة" },
      { id: 238, nameEn: "Research Services", nameAr: "خدمات البحوث" },
      { id: 49,  nameEn: "Legal Services & Consultations", nameAr: "خدمات واستشارات قانونية" },
    ],
  },
  {
    id: 6, nameEn: "Buildings", nameAr: "انشاءات الابنية",
    subs: [
      { id: 50,  nameEn: "Construction", nameAr: "الانشاءات" },
      { id: 51,  nameEn: "Finishing and Maintenance", nameAr: "التشطيب والصيانة" },
      { id: 52,  nameEn: "Steel Construction", nameAr: "انشاءات معدنية" },
      { id: 53,  nameEn: "Prefab", nameAr: "جاهز بريفاب" },
      { id: 56,  nameEn: "Concrete", nameAr: "خرسانة مصنعة" },
      { id: 54,  nameEn: "Insulation works", nameAr: "اعمال العزل" },
      { id: 258, nameEn: "Fencing/Wall Work", nameAr: "اعمال الجدران/السياج" },
      { id: 55,  nameEn: "General Works", nameAr: "اشغال عامة" },
      { id: 296, nameEn: "Improve Building", nameAr: "تحسين وتجميل" },
    ],
  },
  {
    id: 36, nameEn: "Roads & Bridges", nameAr: "الطرق والجسور والانفاق",
    subs: [
      { id: 57,  nameEn: "Construction of Roads, Bridges, and Tunnels", nameAr: "انشاء طرق، جسور، وانفاق" },
      { id: 58,  nameEn: "Asphalt Mixes", nameAr: "خلطات اسفلتية" },
      { id: 60,  nameEn: "Bridges Concrete and Intersections", nameAr: "خرسانية جسور وتقاطعات وانفاق" },
      { id: 61,  nameEn: "Retaining Walls", nameAr: "عبارات وجدران استنادية" },
      { id: 59,  nameEn: "Roads Maintenance, Sidewalks Curbs, Public Works", nameAr: "صيانة طرق، ارصفة واطاريف، اشغال عامة" },
      { id: 232, nameEn: "Roads Requirements", nameAr: "مستلزمات طرق" },
    ],
  },
  {
    id: 37, nameEn: "Water & Sewage", nameAr: "المياه والصرف الصحي",
    subs: [
      { id: 62, nameEn: "Water, Sewer, and Infrastructure", nameAr: "اعمال المياه، الصرف الصحي، والبنية التحتية" },
      { id: 63, nameEn: "Purification and Treatment Plants", nameAr: "محطات تنقية ومعالجة المياه والصرف الصحي" },
    ],
  },
  {
    id: 38, nameEn: "Electromechanical", nameAr: "مقاولات الكهرباء والميكانيك",
    subs: [
      { id: 64,  nameEn: "Electrical and Mechanical", nameAr: "اعمال الكهرباء والميكانيك" },
      { id: 67,  nameEn: "Renewable Energy", nameAr: "توليد الطاقة والطاقة المتجددة" },
      { id: 78,  nameEn: "Electric Motors, Generators and Transformers", nameAr: "المحركات الكهربائية، المولدات، والمحولات" },
      { id: 251, nameEn: "Pumps, Compressors, Taps, and Valves", nameAr: "المضخات، الضواغط، الصنابير، والصمامات" },
      { id: 250, nameEn: "Lighting Units", nameAr: "وحدات الانارة" },
      { id: 65,  nameEn: "Air Conditioning, Refrigeration, and Ventilation", nameAr: "التكييف، التبريد، التهوية، والمداخن" },
      { id: 66,  nameEn: "Boilers and Heaters", nameAr: "البويلرات، التدفئة، والسخانات الشمسية" },
      { id: 68,  nameEn: "Elevators and Escalators", nameAr: "المصاعد والسلالم الكهربائية" },
      { id: 254, nameEn: "Hydraulic and Pneumatic", nameAr: "أنظمة هيدروليكية ونيوماتية" },
      { id: 69,  nameEn: "Control Systems", nameAr: "انظمة التحكم والاتمتة الصناعية" },
      { id: 253, nameEn: "Smart Systems and Home Automation", nameAr: "الانظمة الذكية وانظمة المباني" },
      { id: 70,  nameEn: "Fire Fighting", nameAr: "انظمة مكافحة الحريق" },
    ],
  },
  {
    id: 39, nameEn: "Specialized Works", nameAr: "اشغال متخصصة",
    subs: [
      { id: 278, nameEn: "Railroads", nameAr: "سكك حديدية" },
      { id: 279, nameEn: "Marine Construction", nameAr: "الانشاءات البحرية" },
      { id: 71,  nameEn: "Well Drilling", nameAr: "آبار المياه" },
      { id: 72,  nameEn: "Dams", nameAr: "السدود" },
      { id: 73,  nameEn: "Mining and Excavation", nameAr: "حفريات وتعدين" },
      { id: 74,  nameEn: "Excavation of Networks", nameAr: "حفريات الشبكات والكوابل" },
      { id: 75,  nameEn: "Industrial Facilities Installation", nameAr: "تركيب منشاَت صناعية" },
      { id: 265, nameEn: "Demolition Works", nameAr: "اعمال الهدم وتحضير المواقع" },
      { id: 297, nameEn: "Maintenance and Operation", nameAr: "الصيانة والتشغيل" },
      { id: 307, nameEn: "Oil Wells", nameAr: "آبار النفط" },
    ],
  },
  {
    id: 12, nameEn: "Industrial and Supplies", nameAr: "الصناعات والتوريدات",
    subs: [
      { id: 201, nameEn: "Oil and Gas", nameAr: "النفط والغاز" },
      { id: 261, nameEn: "Petrochemicals", nameAr: "البتروكيماويات" },
      { id: 211, nameEn: "Industrial Machine", nameAr: "الالات الصناعية والماكينات" },
      { id: 293, nameEn: "Robotics, High Throughput, HTS, Automated Systems", nameAr: "الروبوتات والأنظمة الآلية" },
      { id: 202, nameEn: "Military Industries", nameAr: "الصناعات العسكرية" },
      { id: 203, nameEn: "Metal Industries", nameAr: "الصناعات المعدنية" },
      { id: 204, nameEn: "Wood Industries", nameAr: "الصناعات الخشبية" },
      { id: 210, nameEn: "Aluminum", nameAr: "الالمنيوم" },
      { id: 205, nameEn: "Plastics, Nylon, and Rubber", nameAr: "الصناعات البلاستيكية والنايلون والمطاط" },
      { id: 206, nameEn: "Glass Industries", nameAr: "الصناعات الزجاجية" },
      { id: 207, nameEn: "Chemical Industries", nameAr: "الصناعات الكيميائية" },
      { id: 245, nameEn: "Sponge", nameAr: "الاسفنج" },
      { id: 208, nameEn: "Paper and Cardboard", nameAr: "الورق والكرتون" },
      { id: 209, nameEn: "Electricity and lighting", nameAr: "الكهرباء والانارة" },
      { id: 270, nameEn: "Electricity Distribution Requirements", nameAr: "مستلزمات توزيع الكهرباء" },
      { id: 212, nameEn: "Wires and Cables", nameAr: "الاسلاك والكابلات" },
      { id: 215, nameEn: "Batteries and Accumulators", nameAr: "البطاريات والمراكم" },
      { id: 218, nameEn: "Test and Measurement Equipment", nameAr: "اجهزة ومعدات القياس والاختبار" },
      { id: 249, nameEn: "Cadastral and Navigation Equipments", nameAr: "اجهزة ومعدات المساحة والملاحة" },
      { id: 213, nameEn: "Building Materials", nameAr: "مواد انشائية وبناء" },
      { id: 219, nameEn: "Industrial Tools and Equipment", nameAr: "العدد والادوات واللوازم الصناعية" },
      { id: 214, nameEn: "Sanitary Ware", nameAr: "الادوات الصحية وتوابعها" },
      { id: 222, nameEn: "Ceramic and Porcelain", nameAr: "السيراميك والبورسلان" },
      { id: 229, nameEn: "Pipes and Tubes", nameAr: "المواسير والانابيب" },
      { id: 216, nameEn: "Oils and Grease", nameAr: "الزيوت والشحوم" },
      { id: 217, nameEn: "Paints and Varnishes", nameAr: "الدهانات والورنيش" },
      { id: 236, nameEn: "Filters", nameAr: "الفلاتر والمرشحات" },
      { id: 221, nameEn: "Factories Equipments", nameAr: "تجهيزات المصانع والمعامل" },
      { id: 220, nameEn: "Restaurants and Hotels Equipments", nameAr: "تجهيزات المطاعم والفنادق" },
      { id: 263, nameEn: "Installation, Maintenance and Spare Parts for Industrial Machines", nameAr: "اصلاح وتركيب الآلات والمعدات الصناعية وقطع الغيار" },
      { id: 266, nameEn: "Installation, Maintenance and Spare Parts for Electronic and Visual Equipments", nameAr: "اصلاح وتركيب الاجهزة والمعدات الالكترونية والبصرية وقطع الغيار" },
      { id: 267, nameEn: "Installation, Maintenance and Spare Parts for Electrical Machines and Devices", nameAr: "اصلاح وتركيب المعدات والاجهزة الكهربائية وقطع الغيار" },
      { id: 223, nameEn: "Raw Materials", nameAr: "المواد الخام" },
      { id: 271, nameEn: "Other Industries", nameAr: "صناعات وتوريدات اخرى" },
    ],
  },
  {
    id: 15, nameEn: "Mgmt. & Financial Services", nameAr: "الخدمات الادارية والمالية",
    subs: [
      { id: 101, nameEn: "Business and Management Consultancy", nameAr: "الخدمات الاستشارية التجارية والادارية" },
      { id: 102, nameEn: "Technical Assistance Services", nameAr: "خدمات المساعدة الفنية" },
      { id: 103, nameEn: "Fiscal and Audit Services", nameAr: "الخدمات المحاسبية والتدقيق والمالية" },
      { id: 104, nameEn: "Banking Services", nameAr: "الخدمات المصرفية" },
      { id: 105, nameEn: "Quality Control and Certifications", nameAr: "ادارة الجودة، المواصفات والمقايس، وشهادات الجودة" },
      { id: 106, nameEn: "Qualitative Research and Statistics", nameAr: "البحث النوعي والإحصاء" },
      { id: 107, nameEn: "HR and Recruitment Services", nameAr: "الموارد البشرية وخدمات التوظيف" },
      { id: 108, nameEn: "Building and Facilities Management Services", nameAr: "خدمات إدارة المباني والمرافق" },
    ],
  },
  {
    id: 5, nameEn: "Information and Communications Technology", nameAr: "تكنولوجيا المعلومات والاتصالات",
    subs: [
      { id: 301, nameEn: "AI and Big Data", nameAr: "الذكاء الاصطناعي والبيانات الضخمة" },
      { id: 302, nameEn: "IT Services", nameAr: "خدمات تكنولوجيا المعلومات" },
      { id: 303, nameEn: "Computers, Servers and Laptops", nameAr: "اجهزه الحاسب، الخادم واللابتوب" },
      { id: 304, nameEn: "Mobile, Tablets, and Accessories", nameAr: "اجهزة الهواتف الخلوية واللوحية ومستلزماتها" },
      { id: 305, nameEn: "Software, Applications and Information Systems", nameAr: "البرمجيات والتطبيقات ونظم المعلومات" },
      { id: 306, nameEn: "Software Licenses", nameAr: "رخص البرمجيات" },
      { id: 308, nameEn: "DataCenter Solutions", nameAr: "حلول مراكز البيانات ومستلزماتها" },
      { id: 309, nameEn: "Computer Networks and Accessories", nameAr: "شبكات الحاسوب ولوازمها" },
      { id: 310, nameEn: "Internet Services", nameAr: "خدمات الانترنت" },
      { id: 311, nameEn: "Website Design, Development and Hosting", nameAr: "تصميم وتطوير واستضافة المواقع الالكترونية" },
      { id: 312, nameEn: "Telecommunications", nameAr: "الاتصالات السلكية واللاسلكية ولوازمها" },
      { id: 313, nameEn: "Information Security", nameAr: "امن المعلومات والبيانات" },
      { id: 314, nameEn: "Archiving Systems", nameAr: "أنظمة الأرشفة" },
      { id: 315, nameEn: "Computer Maintenance", nameAr: "صيانة الحاسوب" },
      { id: 316, nameEn: "Computer Accessories and Spare Parts", nameAr: "اكسسوارات الحاسوب وقطع الغيار" },
    ],
  },
  {
    id: 1, nameEn: "Audio & Visual", nameAr: "السمعية والبصرية",
    subs: [
      { id: 401, nameEn: "Sound Systems", nameAr: "انظمة الصوت" },
      { id: 402, nameEn: "Lighting", nameAr: "الاضاءة" },
      { id: 403, nameEn: "Meeting and Conference Rooms Equipment", nameAr: "تجهيز قاعات الاجتماعات والمؤتمرات والسينما" },
      { id: 404, nameEn: "TV and Radio Stations Equipment", nameAr: "تجهيزات القنوات التلفزيونية والمحطات الاذاعية" },
      { id: 405, nameEn: "Video and Film Production", nameAr: "إنتاج الافلام والفيديو والبرامج التليفزيونية" },
      { id: 406, nameEn: "Broadcasting and Newsrooms", nameAr: "البث الاذاعي وغرف الاخبار" },
      { id: 407, nameEn: "Photographic Equipment", nameAr: "معدات التصوير الفوتوغرافي والتلفزيوني" },
      { id: 408, nameEn: "Projection Screens and Devices", nameAr: "اجهزة وشاشات العرض ولوازمها" },
      { id: 409, nameEn: "Interactive Whiteboard", nameAr: "اللوحات الذكية والسبورات الرقمية" },
      { id: 410, nameEn: "Photography Services", nameAr: "خدمات التصوير الفوتوغرافي" },
      { id: 411, nameEn: "Queuing System", nameAr: "نظام الانتظار والطابور" },
      { id: 412, nameEn: "Interpretation Equipment", nameAr: "معدات الترجمة" },
      { id: 413, nameEn: "Music Instruments", nameAr: "الات موسيقية" },
    ],
  },
  {
    id: 23, nameEn: "Real Estate", nameAr: "العقارات والايجارات",
    subs: [
      { id: 501, nameEn: "Investment Opportunities", nameAr: "فرص استثمارية" },
      { id: 502, nameEn: "Purchase and Sale", nameAr: "بيع وشراء العقارات" },
      { id: 503, nameEn: "Rental of Real Estate", nameAr: "تاجير واستئجار العقارات" },
      { id: 504, nameEn: "Real Estate Collateral and Operation", nameAr: "الضمانات والتشغيل" },
    ],
  },
  {
    id: 7, nameEn: "Environment & Agriculture", nameAr: "البيئة والزراعة",
    subs: [
      { id: 601, nameEn: "Agribusiness", nameAr: "الاعمال الزراعية" },
      { id: 602, nameEn: "Agricultural Equipments and Tools", nameAr: "المعدات والادوات الزراعية" },
      { id: 603, nameEn: "Agricultural Systems", nameAr: "الانظمة الزراعية" },
      { id: 604, nameEn: "Gardens services", nameAr: "الحدائق وتنسيق الزهور والبستنة" },
      { id: 605, nameEn: "Seeds", nameAr: "البذور" },
      { id: 606, nameEn: "Insect and Rodent Solutions", nameAr: "مكافحة الحشرات والقوارض" },
      { id: 607, nameEn: "Livestock and Birds", nameAr: "المواشي والطيور الحية" },
      { id: 608, nameEn: "Farms and Reserves Supplies", nameAr: "تجهيزات المزارع النباتية والحيوانية والمحميات" },
      { id: 609, nameEn: "Waste Management and Recycling", nameAr: "ادارة النفايات ومعالجتها" },
      { id: 610, nameEn: "Environmental Testing & Laboratory Services", nameAr: "مختبرات الفحص والتحليل والرقابة البيئية" },
    ],
  },
  {
    id: 16, nameEn: "Marketing", nameAr: "التسويق",
    subs: [
      { id: 701, nameEn: "Market Research and Opinion Polls", nameAr: "ابحاث السوق واستطلاعات الرأي" },
      { id: 702, nameEn: "Public Relations", nameAr: "العلاقات العامة" },
      { id: 703, nameEn: "E-Marketing", nameAr: "التسويق الالكتروني" },
      { id: 704, nameEn: "Marketing Campaigns", nameAr: "حملات تسويقية" },
      { id: 705, nameEn: "Advertising", nameAr: "الدعاية والاعلان" },
      { id: 706, nameEn: "Designs and Signage", nameAr: "التصاميم الاعلانية واللافتات" },
      { id: 707, nameEn: "Exhibitions, events, conferences and awareness campaigns", nameAr: "المعارض والفعاليات والمؤتمرات وحملات التوعية" },
      { id: 708, nameEn: "Press Service", nameAr: "الخدمات الصحفية" },
    ],
  },
  {
    id: 11, nameEn: "Health & Laboratory", nameAr: "الصحة والادوات المخبرية",
    subs: [
      { id: 801, nameEn: "Medical, Scientific & Applied Studies & Research", nameAr: "الدراسات والأبحاث الطبية والعلمية والتطبيقية" },
      { id: 802, nameEn: "Drugs and Pharmaceuticals", nameAr: "الادوية والمستحضرات الصيدلانية" },
      { id: 803, nameEn: "Medical, Laboratory and Technical Devices", nameAr: "الأجهزة الطبية والمخبرية والتقنية" },
      { id: 804, nameEn: "Laboratory Equipment, Supplies & Research Tools", nameAr: "تجهيزات ومستلزمات المختبرات والأبحاث" },
      { id: 805, nameEn: "Medical Equipment and Supplies", nameAr: "المعدات واللوازم الطبية" },
      { id: 806, nameEn: "Maintenance and Spare Parts of Medical Equipment and Laboratory", nameAr: "صيانة الاجهزة الطبية والمخبرية وقطع الغيار" },
      { id: 807, nameEn: "Treatment, Laboratory, and Surgical Services", nameAr: "الخدمات العلاجية والمخبرية والجراحية" },
      { id: 808, nameEn: "Mental Health and Community Care Sector", nameAr: "الصحة النفسية والرعاية المجتمعية" },
      { id: 809, nameEn: "Medical and Laboratory Furniture", nameAr: "اثاث طبي واثاث المختبرات" },
      { id: 810, nameEn: "Sports Equipment and maintenance", nameAr: "معدات واجهزة رياضية وصيانتها" },
      { id: 811, nameEn: "Cosmetics and Personal Care", nameAr: "مستحضرات التجميل والعناية الشخصية" },
      { id: 812, nameEn: "Veterinary Activities and Products", nameAr: "الانشطة والمنتجات والمعدات البيطرية" },
      { id: 813, nameEn: "Medical Waste Management", nameAr: "ادارة النفايات الطبية" },
      { id: 814, nameEn: "COVID-19", nameAr: "كوفيد-19" },
    ],
  },
  {
    id: 19, nameEn: "Monitoring & Security", nameAr: "المراقبة والحماية",
    subs: [
      { id: 901, nameEn: "Monitoring Systems", nameAr: "انظمة المراقبة" },
      { id: 902, nameEn: "Alarms and Security Systems", nameAr: "انظمة الانذار والحماية" },
      { id: 903, nameEn: "Security Services", nameAr: "خدمات الامن والحماية" },
      { id: 904, nameEn: "Safety Equipment", nameAr: "معدات السلامة العامة" },
      { id: 905, nameEn: "Time Attendance", nameAr: "اجهزة مراقبة الدوام" },
      { id: 906, nameEn: "Access Control", nameAr: "انظمة التحكم في المداخل" },
      { id: 907, nameEn: "Inspection Devices", nameAr: "اجهزة تفتيش امني" },
      { id: 908, nameEn: "Security Tools, and Equipments", nameAr: "ادوات ومعدات امنية" },
    ],
  },
  {
    id: 17, nameEn: "Office Supplies & Printing", nameAr: "اللوازم المكتبية والطباعة",
    subs: [
      { id: 1001, nameEn: "Printing Services", nameAr: "خدمات الطباعة" },
      { id: 1002, nameEn: "Printers and Copiers", nameAr: "الات التصوير والطابعات" },
      { id: 1003, nameEn: "Switches, Telephones and Faxes", nameAr: "مقاسم، هواتف وفاكسات" },
      { id: 1004, nameEn: "Scanners", nameAr: "الماسحات الضوئية" },
      { id: 1005, nameEn: "Stationery", nameAr: "القرطاسية" },
      { id: 1006, nameEn: "Inks", nameAr: "الاحبار" },
      { id: 1007, nameEn: "Printers Maintenance and Spare Parts", nameAr: "اعمال صيانة الات الطباعة وقطع الغيار" },
      { id: 1008, nameEn: "Packaging and Binding Equipment", nameAr: "التغليف والتجليد ومعداتها" },
      { id: 1009, nameEn: "Banks Supplies", nameAr: "مستلزمات البنوك" },
      { id: 1010, nameEn: "POS and Barcode", nameAr: "نقاط البيع والباركود" },
      { id: 1011, nameEn: "Office Devices", nameAr: "اجهزة ومعدات مكتبية" },
      { id: 1012, nameEn: "Educational Materials and Tools", nameAr: "مواد ومستلزمات تعليمية" },
    ],
  },
  {
    id: 20, nameEn: "Training & Learning", nameAr: "التعليم والتدريب",
    subs: [
      { id: 1101, nameEn: "Scientific Research, Development & Innovation", nameAr: "البحث العلمي والتطوير والابتكار" },
      { id: 1102, nameEn: "Training Courses", nameAr: "الدورات التدريبية والاستشارات" },
      { id: 1103, nameEn: "E-learning", nameAr: "التعليم الالكتروني" },
      { id: 1104, nameEn: "Scientific & Technical Equipment, Instruments & Supplies", nameAr: "الأجهزة والمعدات العلمية والتقنية ومستلزماتها" },
      { id: 1105, nameEn: "Translation Services", nameAr: "خدمات الترجمة" },
      { id: 1106, nameEn: "Proofreading and Editing", nameAr: "التدقيق اللغوي والتحرير" },
      { id: 1107, nameEn: "Copyright", nameAr: "التاليف والنشر" },
      { id: 1108, nameEn: "Books", nameAr: "الكتب" },
      { id: 1109, nameEn: "Kindergartens and Nurseries", nameAr: "رياض الاطفال والحضانات" },
    ],
  },
  {
    id: 10, nameEn: "Furniture & Decoration", nameAr: "اعمال الاثاث والديكور",
    subs: [
      { id: 1201, nameEn: "Decoration and Interior Design", nameAr: "الديكورات والتصميم الداخلي" },
      { id: 1202, nameEn: "Home Furniture", nameAr: "اثاث منزلي" },
      { id: 1203, nameEn: "Office Furniture", nameAr: "اثاث مكتبي" },
      { id: 1204, nameEn: "Classroom Furniture", nameAr: "اثاث مدرسي" },
      { id: 1205, nameEn: "Metal Furniture", nameAr: "اثاث معدني، اثاث خارجي، واثاث الحدائق" },
      { id: 1206, nameEn: "Furniture Installation and Maintenance", nameAr: "تركيب وصيانة الاثاث" },
      { id: 1207, nameEn: "Kitchens", nameAr: "مطابخ" },
      { id: 1208, nameEn: "Paintwork", nameAr: "اعمال الدهان" },
      { id: 1209, nameEn: "Gypsum, and Drywall", nameAr: "اعمال الجبصين والجبسون بورد" },
      { id: 1210, nameEn: "Curtains", nameAr: "الستائر" },
      { id: 1211, nameEn: "Upholstery", nameAr: "المفروشات" },
    ],
  },
  {
    id: 40, nameEn: "Transport/Logistics", nameAr: "النقل/ الخدمات اللوجستية",
    subs: [
      { id: 1301, nameEn: "Courier", nameAr: "البريد السريع" },
      { id: 1302, nameEn: "Tourism and Travel", nameAr: "السياحة والسفر" },
      { id: 1303, nameEn: "Hajj and Umrah", nameAr: "الحج والعمرة" },
      { id: 1304, nameEn: "Transport and Shipping Services", nameAr: "خدمات النقل والشحن" },
      { id: 1305, nameEn: "Clearance Services", nameAr: "خدمات التخليص الجمركي" },
      { id: 1306, nameEn: "Logistics", nameAr: "الخدمات اللوجستية" },
      { id: 1307, nameEn: "Packaging", nameAr: "التعبئة والتغليف" },
      { id: 1308, nameEn: "Loading and Unloading", nameAr: "خدمات التحميل والتنزيل" },
      { id: 1309, nameEn: "Employee and Student Transportation Service", nameAr: "خدمة نقل الموظفين والطلاب" },
      { id: 1310, nameEn: "Transport of Sludge", nameAr: "نقل الحمأة" },
      { id: 1311, nameEn: "Waste Transport", nameAr: "نقل النفايات" },
      { id: 1312, nameEn: "Valet Parking", nameAr: "خدمات اصطفاف السيارات" },
    ],
  },
  {
    id: 14, nameEn: "Insurance", nameAr: "التامين",
    subs: [
      { id: 1401, nameEn: "Insurance Services", nameAr: "خدمات التامين" },
    ],
  },
  {
    id: 9, nameEn: "Foods", nameAr: "الغذاء",
    subs: [
      { id: 1501, nameEn: "Catering Services", nameAr: "الوجبات الجاهزه وخدمات الاطعام" },
      { id: 1502, nameEn: "Food", nameAr: "المنتجات الغذائية والتموينية" },
      { id: 1503, nameEn: "Meat, Fish and Birds", nameAr: "اللحوم والاسماك والطيور" },
      { id: 1504, nameEn: "Dairy Products", nameAr: "الحليب ومشتقاتة" },
      { id: 1505, nameEn: "Fruits and Vegetables", nameAr: "الخضار والفواكه" },
      { id: 1506, nameEn: "Oil and Olives", nameAr: "الزيت والزيتون" },
      { id: 1507, nameEn: "Water", nameAr: "مياه الشرب" },
      { id: 1508, nameEn: "Soda and Juices", nameAr: "المشروبات الغازية والعصائر" },
      { id: 1509, nameEn: "Grains and Legumes", nameAr: "الحبوب والبقوليات" },
      { id: 1510, nameEn: "Bakery Products and Sweets", nameAr: "منتجات المخابز والحلويات" },
      { id: 1511, nameEn: "Date Products", nameAr: "منتجات التمور" },
      { id: 1512, nameEn: "Animal Food", nameAr: "الاغذية الحيوانية" },
    ],
  },
  {
    id: 43, nameEn: "Electrical Devices & Housewares", nameAr: "الاجهزة الكهربائية والادوات المنزلية",
    subs: [
      { id: 1601, nameEn: "Electrical Appliances", nameAr: "الاجهزة الكهربائية" },
      { id: 1602, nameEn: "Home Appliances", nameAr: "الادوات المنزلية" },
    ],
  },
  {
    id: 3, nameEn: "Clothes & Textile", nameAr: "الملابس والنسيج",
    subs: [
      { id: 1701, nameEn: "Clothing, All Types", nameAr: "الملابس بجميع انواعها" },
      { id: 1702, nameEn: "Clothing and Military Supplies", nameAr: "الملابس والتجهيزات العسكرية" },
      { id: 1703, nameEn: "Occupational Clothing", nameAr: "الملابس والتجهيزات المهنية" },
      { id: 1704, nameEn: "Sportswear", nameAr: "الملابس والتجهيزات الرياضية" },
      { id: 1705, nameEn: "Footwear, Bags, and Leather Products", nameAr: "الاحذية والحقائب المنتجات الجلدية" },
      { id: 1706, nameEn: "Carpets and Rugs", nameAr: "السجاد والموكيت" },
      { id: 1707, nameEn: "Fabrics and Yarns", nameAr: "الاقمشة، خيوط، والكلف" },
      { id: 1708, nameEn: "Linens", nameAr: "البياضات" },
      { id: 1709, nameEn: "Sewing", nameAr: "اعمال الخياطة ولوازمها" },
      { id: 1710, nameEn: "Tents", nameAr: "الخيم والشوادر ومستلزماتها" },
    ],
  },
  {
    id: 2, nameEn: "Cleaning", nameAr: "الخدمات الفندقية والتنظيف",
    subs: [
      { id: 1801, nameEn: "Cleaning Services", nameAr: "خدمات التنظيف والنقل الداخلي" },
      { id: 1802, nameEn: "Cleaning Equipment", nameAr: "معدات تنظيف" },
      { id: 1803, nameEn: "Detergents", nameAr: "المنظفات" },
      { id: 1804, nameEn: "Hygiene Kits", nameAr: "اطقم النظافة الصحية" },
      { id: 1805, nameEn: "Hospitality Services", nameAr: "خدمات الضيافة والفندقة" },
      { id: 1806, nameEn: "Laundry Services", nameAr: "خدمات المصبغة والدراي كلين" },
    ],
  },
  {
    id: 21, nameEn: "Automotive", nameAr: "الاليات والمركبات",
    subs: [
      { id: 1901, nameEn: "Planes", nameAr: "طائرات" },
      { id: 1902, nameEn: "Cars, Pickups, and Buses", nameAr: "السيارات، البيك اب، والباصات" },
      { id: 1903, nameEn: "Trucks", nameAr: "الشاحنات" },
      { id: 1904, nameEn: "Machines", nameAr: "الآليات والمعدات الثقيلة" },
      { id: 1905, nameEn: "Motorcycles and Accessories", nameAr: "الدراجات ومستلزماتها" },
      { id: 1906, nameEn: "Nautical Transportation and Spare Parts", nameAr: "وسائط بحرية ومستلزماتها" },
      { id: 1907, nameEn: "Trains and Accessories", nameAr: "قطارات ومستلزماتها" },
      { id: 1908, nameEn: "Vehicles Rental", nameAr: "استئجار المركبات" },
      { id: 1909, nameEn: "Rental of Machinery", nameAr: "استئجار الاليات والمعدات الثقيلة والشاحنات" },
      { id: 1910, nameEn: "Tires", nameAr: "الاطارات" },
      { id: 1911, nameEn: "Spare Parts", nameAr: "قطع غيار المركبات والاليات وملحقاتها" },
      { id: 1912, nameEn: "Maintenance", nameAr: "صيانة واصلاح المركبات والاليات" },
      { id: 1913, nameEn: "Wash and Lubricating", nameAr: "غسيل، غيار زيت، تشحيم، وبناشر" },
    ],
  },
  {
    id: 30, nameEn: "Auctions & Scrap", nameAr: "المزادات العلنية والسكراب",
    subs: [
      { id: 2001, nameEn: "Scrap", nameAr: "مزادات علنية، سكراب، وخردة" },
      { id: 2002, nameEn: "Camel & Livestock Auction", nameAr: "مزادات الابل والمواشي" },
      { id: 2003, nameEn: "Cars Auction", nameAr: "مزادات السيارات" },
    ],
  },
  {
    id: 22, nameEn: "Miscellaneous", nameAr: "متفرقات",
    subs: [
      { id: 2101, nameEn: "Camps Supplies", nameAr: "لوازم مخيمات ومعسكرات" },
      { id: 2102, nameEn: "Games and Entertainment", nameAr: "الالعاب والترفيه" },
      { id: 2103, nameEn: "Gifts and Accessories", nameAr: "الهدايا والاكسسوارات والزنكوغراف" },
      { id: 2104, nameEn: "Craft and handmade works", nameAr: "الاعمال الحرفية واليدوية" },
      { id: 2105, nameEn: "Wedding Accessories", nameAr: "مستلزمات الافراح" },
      { id: 2106, nameEn: "Workers", nameAr: "العمال" },
      { id: 2107, nameEn: "Tobacco Products", nameAr: "منتجات التبغ" },
      { id: 2108, nameEn: "Animals", nameAr: "الحيوانات" },
      { id: 2109, nameEn: "Misc", nameAr: "متفرقات" },
    ],
  },
  {
    id: 41, nameEn: "Judicial Enforcement", nameAr: "مزادات القضايا التنفيذية",
    subs: [
      { id: 2201, nameEn: "Judicial Enforcement", nameAr: "القضايا التنفيذية" },
    ],
  },
];

/* ─── Helpers ────────────────────────────────────────────────────────────────── */

export function getCategoryLabel(id: number, lang: "en" | "ar"): string {
  for (const parent of categoryTree) {
    if (parent.id === id) return lang === "ar" ? parent.nameAr : parent.nameEn;
    for (const sub of parent.subs) {
      if (sub.id === id) return lang === "ar" ? sub.nameAr : sub.nameEn;
    }
  }
  return `#${id}`;
}

export function getParentId(subId: number): number {
  for (const parent of categoryTree) {
    if (parent.id === subId) return subId;
    for (const sub of parent.subs) {
      if (sub.id === subId) return parent.id;
    }
  }
  return subId;
}

/* ─── Component ──────────────────────────────────────────────────────────────── */

type Props = {
  value: number;
  onChange: (id: number) => void;
  language: "en" | "ar";
};

export function CategoryTreeSelect({ value, onChange, language }: Props) {
  const [open, setOpen]     = useState(false);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set([getParentId(value)]));
  const ref = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  // Auto-expand parent when value changes
  useEffect(() => {
    setExpanded((p) => new Set([...p, getParentId(value)]));
  }, [value]);

  const q = search.trim().toLowerCase();

  const select = (id: number) => {
    onChange(id);
    setOpen(false);
    setSearch("");
  };

  const toggle = (id: number) =>
    setExpanded((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  /* Determine which sub is selected and the parent label breadcrumb */
  const selectedLabel = getCategoryLabel(value, language);
  const parentOfSelected = getParentId(value);
  const parentLabel = value !== parentOfSelected
    ? getCategoryLabel(parentOfSelected, language)
    : null;

  return (
    <div className="cat-tree-wrap" ref={ref}>
      {/* Trigger */}
      <button
        type="button"
        className={`cat-tree-trigger${open ? " cat-tree-trigger-open" : ""}`}
        onClick={() => setOpen((o) => !o)}
      >
        <FolderTree size={13} />
        <span className="cat-tree-trigger-label">
          {parentLabel && <span className="cat-tree-breadcrumb">{parentLabel} › </span>}
          {selectedLabel}
        </span>
        <ChevronDown size={13} className={`cat-tree-chevron${open ? " cat-tree-chevron-up" : ""}`} />
      </button>

      {/* Dropdown */}
      {open && (
        <div className="cat-tree-panel">
          {/* Search */}
          <div className="cat-tree-search">
            <Search size={12} className="cat-tree-search-ico" />
            <input
              autoFocus
              type="text"
              placeholder={language === "ar" ? "ابحث عن فئة أو فئة فرعية..." : "Search category or subcategory..."}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button type="button" className="cat-tree-search-clear" onClick={() => setSearch("")}>
                <X size={12} />
              </button>
            )}
          </div>

          <div className="cat-tree-list">
            {categoryTree.map((parent, idx) => {
              const matchedSubs = q
                ? parent.subs.filter(
                    (s) => s.nameEn.toLowerCase().includes(q) || s.nameAr.includes(q)
                  )
                : parent.subs;

              const parentHits = !q || parent.nameEn.toLowerCase().includes(q) || parent.nameAr.includes(q);
              if (!parentHits && matchedSubs.length === 0) return null;

              // Force expand when searching and there are sub-matches
              const isExpanded = expanded.has(parent.id) || (q.length > 0 && matchedSubs.length > 0);
              const subsToShow = q ? matchedSubs : parent.subs;

              return (
                <div key={parent.id} className="cat-tree-parent">
                  {/* Parent row — clicking toggles expand only */}
                  <button
                    type="button"
                    className="cat-tree-parent-row"
                    onClick={() => toggle(parent.id)}
                  >
                    <span className="cat-tree-parent-num">{idx + 1}</span>
                    <span className="cat-tree-name">
                      <span className="cat-tree-name-ar" dir="rtl">{parent.nameAr}</span>
                      <span className="cat-tree-name-en">{parent.nameEn}</span>
                    </span>
                    <span className="cat-tree-sub-count">{parent.subs.length}</span>
                    <span className={`cat-tree-expand-ico${isExpanded ? " open" : ""}`}>
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </span>
                  </button>

                  {/* Subcategory rows */}
                  {isExpanded && (
                    <div className="cat-tree-subs">
                      {subsToShow.map((sub) => {
                        const sel = value === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            className={`cat-tree-sub-row${sel ? " cat-tree-selected" : ""}`}
                            onClick={() => select(sub.id)}
                          >
                            <span className="cat-tree-sub-dot" />
                            <span className="cat-tree-sub-name">
                              <span dir="rtl">{sub.nameAr}</span>
                              <span className="cat-tree-sub-en">{sub.nameEn}</span>
                            </span>
                            {sel && <Check size={12} className="cat-tree-check" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
