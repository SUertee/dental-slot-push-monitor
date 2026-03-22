const axios = require('axios');
const dotenv = require('dotenv');

dotenv.config();

// 将逗号分隔的环境变量解析为清洗后的字符串数组。
function parseCsv(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const cfg = {
  monitorUrl: process.env.MONITOR_URL,
  monitorMethod: String(process.env.MONITOR_METHOD || 'GET').toUpperCase(),
    monitorRequestBody: process.env.MONITOR_REQUEST_BODY || '',
  monitorContentType: process.env.MONITOR_CONTENT_TYPE || 'application/json;charset=UTF-8',
  monitorReferer: process.env.MONITOR_REFERER || '',
  monitorOrigin: process.env.MONITOR_ORIGIN || '',
  monitorRequestSource: process.env.MONITOR_REQUEST_SOURCE || '',
  monitorCookie: process.env.MONITOR_COOKIE,
  monitorUserAgent: process.env.MONITOR_USER_AGENT || 'Mozilla/5.0',
  pollIntervalSeconds: Number(process.env.POLL_INTERVAL_SECONDS || 90),
  jitterSeconds: Number(process.env.JITTER_SECONDS || 15),
  requestTimeoutMs: Number(process.env.REQUEST_TIMEOUT_MS || 15000),
  barkEndpoint: process.env.BARK_ENDPOINT,
  serverchanSendKeys: [
    ...parseCsv(process.env.SERVERCHAN_SENDKEY),
    ...parseCsv(process.env.SERVERCHAN_SENDKEYS)
  ],
  startupTestPush: String(process.env.STARTUP_TEST_PUSH || 'false').toLowerCase() === 'true',
  pushTitlePrefix: process.env.PUSH_TITLE_PREFIX || '牙科余号提醒'
};

const state = {
  // 用于去重：当余号数据未变化时不重复推送。
  lastFingerprint: null,
  // 记录上次可用余号数量，用于触发“余号消失”提醒。
  lastSlotCount: 0,
  // 登录失效提醒节流，避免反复刷屏。
  lastUnauthorizedAt: 0
};

// 进入监控循环前校验运行配置。
function validateConfig() {
  const missing = [];
  if (!cfg.monitorUrl) missing.push('MONITOR_URL');
  if (!cfg.monitorCookie) missing.push('MONITOR_COOKIE');

  if (missing.length > 0) {
    throw new Error(`Missing required env: ${missing.join(', ')}`);
  }

  if (!cfg.barkEndpoint && cfg.serverchanSendKeys.length === 0) {
    throw new Error('At least one push channel is required: BARK_ENDPOINT or SERVERCHAN_SENDKEY(S)');
  }

  if (!/^https?:\/\//.test(cfg.monitorUrl)) {
    throw new Error('MONITOR_URL must be a valid http(s) URL');
  }

  if (!['GET', 'POST'].includes(cfg.monitorMethod)) {
    throw new Error('MONITOR_METHOD must be GET or POST');
  }

  if (cfg.barkEndpoint && !/^https?:\/\//.test(cfg.barkEndpoint)) {
    throw new Error('BARK_ENDPOINT must be a valid http(s) URL');
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ts() {
  return new Date().toISOString();
}

function isLikelyUnauthorized(err, response) {
  const code = response?.status;
  if (code === 401 || code === 403) return true;

  const msg = err?.message || '';
  const lower = String(msg).toLowerCase();
  return lower.includes('unauthorized') || lower.includes('forbidden');
}

function isDetailAvailable(detail) {
  const ncode = Number(detail?.ncode ?? 0);
  if (ncode > 0) return true;

  const statusView = String(detail?.productStatusView || '');
  if (statusView.includes('约满') || statusView.includes('停诊')) return false;

  const productStatus = Number(detail?.productStatus);
  if (productStatus === 2) return false;

  return true;
}

// 从接口响应中提取所有可预约余号（支持多种接口结构）。
function extractSlots(data) {
  const slots = [];

  // 结构1：旧脚本结构（regInfos / scheduleInfos / regLeaveCount）
  if (Array.isArray(data)) {
    for (const item of data) {
      const regInfos = Array.isArray(item?.regInfos) ? item.regInfos : [];
      for (const reg of regInfos) {
        const scheduleInfos = Array.isArray(reg?.scheduleInfos) ? reg.scheduleInfos : [];
        for (const schedule of scheduleInfos) {
          const leave = Number(schedule?.regLeaveCount ?? 0);
          if (leave > 0) {
            slots.push({
              date: String(item?.regDate || ''),
              department: String(item?.deptName || ''),
              doctor: String(reg?.doctorName || ''),
              period: String(schedule?.timeDesc || schedule?.noonDesc || ''),
              remain: leave
            });
          }
        }
      }
    }

    return slots;
  }

  // 结构2：114yygh 医生详情结构（data.doctors[].detail[]）
  const rootData = data?.data && typeof data?.data === 'object' ? data.data : data;
  const doctors = Array.isArray(rootData?.doctors) ? rootData.doctors : [];
  const dutyDate = String(rootData?.dutyDate || '');
  const deptName = String(rootData?.dept2Name || '');

  for (const doctor of doctors) {
    const details = Array.isArray(doctor?.detail) ? doctor.detail : [];
    for (const detail of details) {
      if (!isDetailAvailable(detail)) continue;

      const ncode = Number(detail?.ncode ?? 0);
      slots.push({
        date: dutyDate,
        department: deptName,
        doctor: String(doctor?.doctorName || ''),
        period: String(detail?.dutyCodeView || ''),
        remain: ncode > 0 ? ncode : null,
        status: String(detail?.productStatusView || '')
      });
    }
  }

  return slots;
}

// 生成稳定指纹，用于判断余号内容是否变化。
function buildFingerprint(slots) {
  if (!slots.length) return 'empty';

  return slots
    .map((s) => [s.date, s.department, s.doctor, s.period, s.remain].join('|'))
    .sort()
    .join('||');
}

// 生成便于阅读的推送消息正文。
function formatSlotMessage(slots) {
  const lines = slots.slice(0, 12).map((s) => {
    const date = s.date || '未知日期';
    const dept = s.department || '未知科室';
    const doctor = s.doctor || '未知医生';
    const period = s.period || '未知时段';
    const remainText =
      typeof s.remain === 'number' && Number.isFinite(s.remain)
        ? `剩余${s.remain}`
        : s.status || '有号';
    return `${date} ${period} | ${dept} | ${doctor} | ${remainText}`;
  });

  const extra = slots.length > 12 ? `\n...还有 ${slots.length - 12} 条` : '';
  return lines.join('\n') + extra;
}

// Bark 推送通道（可选）。
async function pushBark(title, body, group = 'dental-slot-monitor') {
  if (!cfg.barkEndpoint) return;

  const payload = {
    title,
    body,
    group,
    level: 'active',
    isArchive: 1
  };

  await axios.post(cfg.barkEndpoint, payload, {
    timeout: 10000,
    headers: {
      'Content-Type': 'application/json'
    }
  });
}

// Server酱推送通道（可选），支持多个 SendKey。
async function pushServerChan(title, body) {
  if (cfg.serverchanSendKeys.length === 0) return;

  const tasks = cfg.serverchanSendKeys.map((key) =>
    axios.post(`https://sctapi.ftqq.com/${key}.send`, null, {
      timeout: 10000,
      params: {
        title,
        desp: body
      }
    })
  );

  const results = await Promise.allSettled(tasks);
  const failed = results.filter((r) => r.status === 'rejected');
  if (failed.length === results.length) {
    const reasons = failed.map((r) => r.reason?.message || String(r.reason)).join(' | ');
    throw new Error(`All ServerChan keys failed: ${reasons}`);
  }
}

// 并行调用所有已配置通道；仅当全部失败时抛错。
async function pushAll(title, body) {
  const tasks = [pushBark(title, body), pushServerChan(title, body)];
  const results = await Promise.allSettled(tasks);
  const failed = results.filter((r) => r.status === 'rejected');
  if (failed.length === results.length) {
    const reasons = failed.map((r) => r.reason?.message || String(r.reason)).join(' | ');
    throw new Error(`All push channels failed: ${reasons}`);
  }
}

// 使用抓到的 URL + Cookie 执行一次接口查询。
async function fetchRawData() {
  const headers = {
    Cookie: cfg.monitorCookie,
    'User-Agent': cfg.monitorUserAgent,
    Accept: 'application/json, text/plain, */*',
    Referer: cfg.monitorReferer || undefined,
    Origin: cfg.monitorOrigin || undefined,
    'Request-Source': cfg.monitorRequestSource || undefined
  };

  let data;
  if (cfg.monitorMethod === 'POST') {
    headers['Content-Type'] = cfg.monitorContentType;
    if (cfg.monitorRequestBody) {
      if (cfg.monitorContentType.toLowerCase().includes('application/json')) {
        try {
          data = JSON.parse(cfg.monitorRequestBody);
        } catch {
          data = cfg.monitorRequestBody;
        }
      } else {
        data = cfg.monitorRequestBody;
      }
    }
  }

  const response = await axios.request({
    method: cfg.monitorMethod,
    url: cfg.monitorUrl,
    data,
    timeout: cfg.requestTimeoutMs,
    headers,
    validateStatus: () => true
  });

  return response;
}

// 单轮监控：请求、解析、比对并在变化时推送。
async function runOnce() {
  try {
    const response = await fetchRawData();

    if (response.status >= 400) {
      if (isLikelyUnauthorized(null, response)) {
        const now = Date.now();
        if (now - state.lastUnauthorizedAt > 30 * 60 * 1000) {
          state.lastUnauthorizedAt = now;
          await pushAll(
            `${cfg.pushTitlePrefix} - 登录失效`,
            `检测到状态码 ${response.status}，Cookie 可能过期，请重新抓包更新。`
          );
        }
      }

      console.error(`[${ts()}] Request failed, status=${response.status}`);
      return;
    }

    const slots = extractSlots(response.data);
    const currentFingerprint = buildFingerprint(slots);

    if (slots.length === 0) {
      if (state.lastSlotCount > 0) {
        await pushAll(`${cfg.pushTitlePrefix} - 余号消失`, '当前检测到余号已为 0');
      }

      state.lastSlotCount = 0;
      state.lastFingerprint = currentFingerprint;
      console.log(`[${ts()}] No available slots.`);
      return;
    }

    const changed = currentFingerprint !== state.lastFingerprint;
    if (changed) {
      await pushAll(
        `${cfg.pushTitlePrefix} - 有余号 (${slots.length})`,
        formatSlotMessage(slots)
      );
      console.log(`[${ts()}] Slot update pushed. count=${slots.length}`);
    } else {
      console.log(`[${ts()}] Slots unchanged. count=${slots.length}`);
    }

    state.lastSlotCount = slots.length;
    state.lastFingerprint = currentFingerprint;
  } catch (err) {
    const message = err?.message || String(err);
    const unauthorized = isLikelyUnauthorized(err, null);

    if (unauthorized) {
      const now = Date.now();
      if (now - state.lastUnauthorizedAt > 30 * 60 * 1000) {
        state.lastUnauthorizedAt = now;
        try {
          await pushAll(
            `${cfg.pushTitlePrefix} - 登录异常`,
            '请求出现鉴权错误，Cookie 可能过期，请重新抓包更新。'
          );
        } catch (pushErr) {
          console.error(`[${ts()}] Push error after unauthorized: ${pushErr?.message || pushErr}`);
        }
      }
    }

    console.error(`[${ts()}] Run failed: ${message}`);
  }
}

// 增加随机抖动，降低固定频率请求特征。
function nextDelayMs() {
  const jitter = Math.max(cfg.jitterSeconds, 0);
  const randomJitter = Math.floor(Math.random() * (jitter + 1));
  return (Math.max(cfg.pollIntervalSeconds, 10) + randomJitter) * 1000;
}

// 持续后台轮询主循环。
async function loop() {
  while (true) {
    await runOnce();
    const delay = nextDelayMs();
    console.log(`[${ts()}] Next check in ${Math.round(delay / 1000)}s`);
    await sleep(delay);
  }
}

// 程序入口：校验配置，按需发送启动测试，然后进入监控循环。
(async () => {
  validateConfig();
  console.log(`[${ts()}] dental-slot-push-monitor started.`);

  if (cfg.startupTestPush) {
    try {
      await pushAll(
        `${cfg.pushTitlePrefix} - 启动测试`,
        '抓包脚本已启动'
      );
      console.log(`[${ts()}] Startup test push sent.`);
    } catch (err) {
      console.error(`[${ts()}] Startup test push failed: ${err?.message || err}`);
    }
  }

  await loop();
})();
