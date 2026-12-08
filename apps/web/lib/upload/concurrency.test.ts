import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isMobileBrowser, networkHints, recommendedPartConcurrency } from './concurrency';

const DESKTOP_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

test('默认并发：桌面 4，移动 2', () => {
  assert.equal(recommendedPartConcurrency({ mobile: false }), 4);
  assert.equal(recommendedPartConcurrency({ mobile: true }), 2);
  assert.equal(recommendedPartConcurrency({ mobile: false, effectiveType: '4g', downlinkMbps: 10 }), 4);
  assert.equal(recommendedPartConcurrency({ mobile: true, effectiveType: '4g', downlinkMbps: 10 }), 2);
});

test('网络差或开了省流量时下调', () => {
  assert.equal(recommendedPartConcurrency({ mobile: false, saveData: true }), 1);
  assert.equal(recommendedPartConcurrency({ mobile: false, effectiveType: '2g' }), 1);
  assert.equal(recommendedPartConcurrency({ mobile: false, effectiveType: 'slow-2g' }), 1);
  assert.equal(recommendedPartConcurrency({ mobile: false, effectiveType: '3g' }), 2);
  assert.equal(recommendedPartConcurrency({ mobile: true, effectiveType: '3g' }), 2);
  assert.equal(recommendedPartConcurrency({ mobile: false, effectiveType: '4g', downlinkMbps: 1.2 }), 1);
  assert.equal(recommendedPartConcurrency({ mobile: false, effectiveType: '4g', downlinkMbps: 3 }), 2);
  assert.equal(recommendedPartConcurrency({ mobile: false, effectiveType: '4g', downlinkMbps: 5 }), 4);
  // 浏览器给不出带宽（0 或缺失）时不据此下调。
  assert.equal(recommendedPartConcurrency({ mobile: false, downlinkMbps: 0 }), 4);
});

test('识别移动浏览器', () => {
  assert.equal(isMobileBrowser({ userAgent: DESKTOP_CHROME, platform: 'Win32', maxTouchPoints: 0 }), false);
  assert.equal(isMobileBrowser({ userAgent: MAC_SAFARI, platform: 'MacIntel', maxTouchPoints: 0 }), false);
  assert.equal(isMobileBrowser({ userAgent: IPHONE, platform: 'iPhone', maxTouchPoints: 5 }), true);
  assert.equal(isMobileBrowser({ userAgent: ANDROID, platform: 'Linux armv81', maxTouchPoints: 5 }), true);
  // iPadOS 的 Safari 自称是 Mac，但有多点触摸。
  assert.equal(isMobileBrowser({ userAgent: MAC_SAFARI, platform: 'MacIntel', maxTouchPoints: 5 }), true);
  // 带触摸屏的 Windows 笔记本仍然是桌面。
  assert.equal(isMobileBrowser({ userAgent: DESKTOP_CHROME, platform: 'Win32', maxTouchPoints: 10 }), false);
  assert.equal(isMobileBrowser({ userAgent: DESKTOP_CHROME, userAgentData: { mobile: true } }), true);
  assert.equal(isMobileBrowser({}), false);
});

test('从浏览器信息得到并发数', () => {
  assert.equal(recommendedPartConcurrency(networkHints({ userAgent: DESKTOP_CHROME, platform: 'Win32' })), 4);
  assert.equal(recommendedPartConcurrency(networkHints({ userAgent: ANDROID, connection: { effectiveType: '4g', downlink: 8 } })), 2);
  assert.equal(recommendedPartConcurrency(networkHints({ userAgent: ANDROID, connection: { effectiveType: '4g', saveData: true } })), 1);
  assert.equal(recommendedPartConcurrency(networkHints({ userAgent: DESKTOP_CHROME, connection: { effectiveType: '3g', downlink: 0.7 } })), 1);
});
