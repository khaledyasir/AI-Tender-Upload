import test from 'node:test';
import assert from 'node:assert/strict';
import { categorizeError, isAiAccessProblem } from '../server/extract-url.mjs';
import { isTransient } from '../server/lib/limiter.mjs';

const AUTH = '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}';

test('an AI key problem is named as such (not "this link could not be read") and is flagged fatal', () => {
  assert.match(categorizeError(new Error(AUTH)), /AI service did not accept .* key/);
  assert.equal(isAiAccessProblem(new Error(AUTH)), true);
  assert.equal(isAiAccessProblem(new Error('page.goto: Timeout 45000ms exceeded')), false);
  assert.match(categorizeError(new Error('Your credit balance is too low')), /run out of credit/);
});

test('a website our server cannot reach is not reported as "slow"', () => {
  assert.match(categorizeError(new Error('connect ETIMEDOUT 82.212.98.10:443')), /could not connect to this website/);
  assert.match(categorizeError(new Error('page.goto: net::ERR_TUNNEL_CONNECTION_FAILED at https://x.jo/')), /block our server/);
  assert.match(categorizeError(new Error('page.goto: Timeout 45000ms exceeded')), /took too long/);
  assert.equal(isTransient(categorizeError(new Error('connect ETIMEDOUT 1.2.3.4:443'))), false); // no pointless retries
  assert.equal(isTransient(categorizeError(new Error('rate_limit_error'))), true);
});
