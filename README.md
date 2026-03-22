# Dental Slot Push Monitor

用于监控牙科挂号余号并推送提醒（支持 Bark / Server酱）。

## 功能

- 定时轮询余号接口（支持随机抖动，降低固定请求特征）
- 自动解析 `regInfos -> scheduleInfos -> regLeaveCount`
- 有余号时推送提醒（支持多通道并行）
- 余号状态变化才推送，避免重复刷屏
- Cookie 失效（401/403）时推送告警（30 分钟节流）

## 目录

- `src/index.js`：主程序
- `.env.example`：环境变量模板

## 使用方法

1. 安装依赖

```bash
npm install
```

2. 复制配置模板并填写

```bash
cp .env.example .env
```

重点配置：

- `MONITOR_URL`：你从 Charles 抓到的余号查询 URL（完整带参数）
- `MONITOR_METHOD`：请求方法（`GET`/`POST`，按抓包填写）
- `MONITOR_REQUEST_BODY`：仅 `POST` 需要，填抓包请求体原文
- `MONITOR_CONTENT_TYPE`：仅 `POST` 需要，与抓包保持一致
- `MONITOR_REFERER`：可选，建议填写抓包里的 Referer
- `MONITOR_ORIGIN`：可选，建议填写抓包里的 Origin
- `MONITOR_REQUEST_SOURCE`：可选，按抓包填写（例如 `WE_CHAT`）
- `MONITOR_DOCTOR_KEYWORD`：可选，医生关键词过滤（例如 `牙体牙髓`）
- `MONITOR_COOKIE`：同一个请求中的 Cookie（会过期）
- `BARK_ENDPOINT`：可选，Bark 推送地址，如 `https://api.day.app/xxxx`
- `SERVERCHAN_SENDKEY`：可选，Server酱 SendKey，支持逗号分隔多个 key
- `SERVERCHAN_SENDKEYS`：可选，`SERVERCHAN_SENDKEY` 的多 key 别名（同样支持逗号分隔）
- `STARTUP_TEST_PUSH`：可选，`true/false`，是否在启动时发送一次测试通知

说明：`BARK_ENDPOINT` 和 `SERVERCHAN_SENDKEY(S)` 至少配置一个。多个 key 会并行发送。

双人推送示例：

```env
SERVERCHAN_SENDKEY="SCT_你的key,SCT_你女朋友的key"
```

114yygh 常见 POST 配置示例：

```env
MONITOR_METHOD="POST"
MONITOR_CONTENT_TYPE="application/json;charset=UTF-8"
MONITOR_ORIGIN="https://www.114yygh.com"
MONITOR_REQUEST_SOURCE="WE_CHAT"
MONITOR_DOCTOR_KEYWORD="牙体牙髓"
MONITOR_REQUEST_BODY='{"hosCode":"H08110010","dept2Code":"1100101","dutyDate":"20260329","dutyCode":"1"}'
```

3. 启动

```bash
npm start
```

如果需要启动即验证通道，请在 `.env` 中设置：

```env
STARTUP_TEST_PUSH=true
```

## Docker 部署

1. 准备 `.env`（本项目根目录）

2. 构建并后台启动

```bash
docker compose up -d --build
```

3. 查看运行日志

```bash
docker logs -f dental-monitor
```

4. 更新 Cookie 后重启

```bash
docker compose up -d
```

## Mac 一键同步到服务器

抓到新 Cookie 后，你可以在 Mac 一键同步 `.env` 到服务器并自动重启容器。

命令：

```bash
npm run deploy:env -- <user@host> <remote_project_dir> [ssh_port]
```

示例：

```bash
npm run deploy:env -- root@1.2.3.4 /opt/dental-slot-push-monitor 22
```

也支持环境变量方式：

```bash
export DEPLOY_TARGET="root@1.2.3.4"
export DEPLOY_REMOTE_DIR="/opt/dental-slot-push-monitor"
export DEPLOY_PORT="22"
npm run deploy:env
```

## 推荐参数

- `POLL_INTERVAL_SECONDS=90`
- `JITTER_SECONDS=15`

## 注意

- 仅建议用于余号提醒，不建议自动挂号下单。
- Cookie 会过期，收到“登录失效/登录异常”提醒后，需要重新抓包更新。
- 请使用你自己的账号数据，避免泄露隐私信息。

## 抓包与 URL 组合（中英双语）

### 1) 抓包步骤 / Packet Capture Steps

1. 手机和 Mac 连接同一 Wi-Fi。  
   Connect your phone and Mac to the same Wi-Fi network.
2. 打开 Charles，并开启 `Proxy -> macOS Proxy`。  
   Open Charles and enable `Proxy -> macOS Proxy`.
3. 在手机上打开医院挂号页面，进入牙科余号查询，并触发一次查询。  
   On your phone, open the hospital registration page, enter the dental slot query page, and trigger one query.
4. 在 Charles 里找到这条请求（`GET` 或 `POST`，返回 JSON）。  
   In Charles, find that request (`GET` or `POST`, returning JSON).

### 2) URL 怎么结合 / How URL Is Combined

- 你不需要手动拼接 URL。  
  You do not need to manually assemble the URL.
- 直接复制 Charles 里该请求的完整 URL（包含所有 query 参数）到 `MONITOR_URL`。  
  Copy the full request URL from Charles (including all query parameters) into `MONITOR_URL`.
- 从同一条请求里复制 `Cookie` 请求头到 `MONITOR_COOKIE`。  
  Copy the `Cookie` header from the same request into `MONITOR_COOKIE`.

示例 / Example:

```text
MONITOR_URL = https://example.com/api/query?deptId=123&date=2026-03-17&hospitalId=abc
MONITOR_COOKIE = SESSION=xxxx; token=yyyy; ...
```

关键点 / Key Point:

- `MONITOR_URL` + `MONITOR_COOKIE` 必须来自同一条请求。  
  `MONITOR_URL` and `MONITOR_COOKIE` must come from the same request.
