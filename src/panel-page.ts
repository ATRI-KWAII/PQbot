import type { Status } from "./panel.ts";

const states = {
  online: ["在线", "QQ 网关已连接。"],
  offline: ["离线", "QQ 网关尚未连接，或连接已中断。"],
  unconfigured: ["未配置", "当前面板未接入 QQ 机器人。"],
};

export function page(status?: Status, failed = false) {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PQbot · 管理面板</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f4f6f5;color:#142b2a;font:16px/1.6 system-ui,sans-serif;display:grid;min-height:100svh;place-items:center;padding:20px}
main{width:min(100%,420px);padding:clamp(24px,6vw,40px);background:white;border:1px solid #d8e1df;border-radius:12px;box-shadow:0 8px 30px #17332b08}
header,footer,h2{display:flex;align-items:center;gap:12px}
header{font-weight:750;font-size:21px;letter-spacing:-.6px}
svg{background:#095e51;border-radius:8px}
h1{font-size:26px;margin:32px 0 18px}
label,footer,p{color:#526463;font-size:14px}
input,button{font:inherit;border-radius:6px;width:100%;padding:11px 14px}
input{border:1px solid #adbfba;margin:6px 0 18px}
button,a{cursor:pointer;background:#095e51;border:0;color:white;font-weight:600}
a{display:block;border-radius:6px;padding:11px;text-align:center;text-decoration:none}
button:hover,a:hover{background:#06493e}
:focus-visible{outline:3px solid #36a68e;outline-offset:3px}
footer{border-top:1px solid #e2e9e6;margin-top:28px;padding-top:18px;justify-content:space-between}
footer button{background:white;color:#095e51;padding:4px}
footer button:hover{background:#edf6f4}
h2{font-size:20px;margin:0}
h2:before{content:"";width:10px;height:10px;background:#798687;border-radius:50%}
.online:before{background:#148459}.offline:before{background:#cb611e}
[role=alert]{color:#a32b22}
</style></head>
<body><main>
<header><svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
<path d="M8 24V14Q8 11 11 11H25Q28 11 28 14V22Q28 25 25 25H14L8 29Z M18 11V6 M14 16V20 M22 16V20" stroke="white" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>PQbot</header>
${status ? `
<h1>QQ 连接状态</h1>
<h2 class="${status}">${states[status][0]}</h2>
<p>${states[status][1]}</p>
<a href="/">刷新状态</a>
<footer>本地管理员<form action="/logout" method="post"><button>退出登录</button></form></footer>
` : `
<h1>登录管理面板</h1>
<form method="post" action="/login">
<label for="key">管理密钥</label>
<input id="key" type="password" name="key" autocomplete="current-password" required>
${failed ? '<p role="alert">密钥无效，请重新输入。</p>' : ''}
<button>登录</button>
</form>
<footer>仅限本地管理员使用</footer>
`}
</main></body></html>`;
}
