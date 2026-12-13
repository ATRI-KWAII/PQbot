# Linux 独立部署与回滚

以下以 Debian/Ubuntu、systemd 和已有 Nginx 站点为例。PQbot 进程同时运行腾讯 SDK 和管理面板。面板只监听 127.0.0.1:8787，独立子域名通过 Nginx 的 HTTPS 入口访问。同机现有站点、默认虚拟主机和证书继续由原配置管理。使用自己有权管理的域名、机器人和测试群。

## 准备服务账号与版本

先确认 /usr/bin/node 为 Node.js 22.19 以上版本，推荐 Node.js 24。若 Node 安装在其他位置，将服务文件中的 ExecStart 改为其绝对路径。不要从个人 home 目录运行服务。

首次在主机上创建专用无登录账号。发布版本使用锁文件安装，准备和检查时使用普通用户。以下假定当前目录已经检出待部署的提交。

~~~sh
sudo groupadd --system pqbot
sudo useradd --system --gid pqbot --home-dir /var/lib/pqbot --shell /usr/sbin/nologin pqbot
sudo install -d -m 0755 /opt/pqbot/releases
sudo install -d -m 0700 /etc/pqbot /var/backups/pqbot
sudo install -d -o pqbot -g pqbot -m 0700 /var/lib/pqbot

npm ci --ignore-scripts
npm run check
release=$(git rev-parse HEAD)
test -z "$(git status --porcelain)" &&
  sudo mkdir "/opt/pqbot/releases/$release" &&
  sudo cp -r src node_modules "/opt/pqbot/releases/$release/" &&
  sudo chmod -R a+rX "/opt/pqbot/releases/$release"
sudo install -m 0644 deploy/pqbot.service /etc/systemd/system/pqbot.service
~~~

只有创建了新的版本目录才继续复制。每个版本目录保留自己的依赖，服务账号只读代码。示例单元允许网络连接和写入自己的状态目录，移除 Linux capabilities，并隔离 home 和临时目录。首轮联调只配置面板和 QQ，按需另行评估应用的可选能力及授权。 [systemd 服务隔离与状态目录](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)

## 初始化私有配置与服务

在 /etc/pqbot/pqbot.env 创建由 root 持有、权限为 0600 的 systemd 环境文件，用受信编辑器填写。以下仅为格式示例，空凭证可先验收面板，此时会显示“未配置”。

~~~ini
PANEL_PUBLIC_ORIGIN=https://panel.example.test
QQBOT_APP_ID=
QQBOT_APP_SECRET=
# 可选：启用成员记忆时使用这个私有目录中的绝对路径。
# QQBOT_MEMORY_DB=/var/lib/pqbot/member-memory.sqlite
~~~

PANEL_PUBLIC_ORIGIN 填浏览器访问的完整 HTTPS 来源，域名用小写，使用规范端口，省略路径和末尾斜杠。生产环境使用实际证书对应的域名。应用要求 Host 和登录表单的 Origin 匹配所配置的来源，并为 HTTPS 会话设置 Secure、HttpOnly 和 SameSite=Strict。

~~~sh
sudo touch /etc/pqbot/pqbot.env
sudo chmod 0600 /etc/pqbot/pqbot.env
sudoedit /etc/pqbot/pqbot.env
sudo ln -s "releases/$release" /opt/pqbot/current
sudo -u pqbot sh -c 'cd /var/lib/pqbot && umask 077 && /usr/bin/node --experimental-strip-types /opt/pqbot/current/src/panel.ts --init'
sudo systemctl daemon-reload
sudo systemctl enable --now pqbot.service
sudo systemctl is-active pqbot.service
sudo ss -ltn 'sport = :8787'
~~~

面板密钥位于 /var/lib/pqbot/credentials/panel.key，由运行账号持有，权限为 0600。只通过受信渠道交给需要登录的管理员。面板设置保存在 /var/lib/pqbot/data/panel-settings.json。QQ、模型及其它凭据留在部署机的私有配置中。保持 8787 为回环端口，防火墙沿用已有 Web 入口。

## 新增 HTTPS 虚拟主机并验收

1. 在自己控制的测试子域名配置指向测试机的 DNS，并准备匹配的受信证书。根据 [Nginx 虚拟主机模板](../deploy/nginx-panel.conf) 替换域名和证书位置，与现有站点的虚拟主机一起加载。保留现有默认站点和监听项。使用 443 的公网站点应在共享配置中启用适用的 TLS 1.2/1.3 策略。 [Nginx HTTPS 与 SNI 配置](https://nginx.org/en/docs/http/configuring_https_servers.html)
2. 执行 sudo nginx -t，通过后执行 sudo systemctl reload nginx。代理应保留浏览器访问的 Host，应用使用原始 Origin 核对登录来源。 [Nginx 代理请求头](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)
3. 用浏览器打开测试子域名，核对证书、匿名页面无状态、未登录访问 /api/status 返回 401。用管理密钥登录后刷新。SDK 已连接时显示“在线”，断线或连接失败显示“离线”，未填完整 QQ 凭证显示“未配置”。退出后重放旧 Cookie 应返回 401。用新请求访问同机站点，核对其状态码和页面。
4. 在可丢弃环境中中断 QQ 上游，保持面板和代理运行。沿用同一个登录会话，按顺序见到“离线”和恢复后的“在线”。重启 pqbot.service 后，旧面板 Cookie 返回 401，登录后再次检查 QQ 状态。进程重启会清理短期对话、授权、事件去重和面板会话。机器人重新建立连接，持久化文件和面板密钥由状态目录保留。真实 QQ 收发另按 [#3 的真机步骤](../HANDOFF.md#真实-qq-测试步骤本次未执行) 验证。

## 备份、升级和回滚

在升级前记录当前发布号，并短暂停止 PQbot，确保 SQLite 的数据库与可能存在的辅助文件一起备份。Nginx 和同机站点保持运行。备份含凭据和可能存在的成员记忆，保存在仅管理员可读的目录。DNS 和 TLS 证书按站点原有流程单独维护。

~~~sh
previous=$(sudo readlink /opt/pqbot/current)
backup="/var/backups/pqbot/pre-$(date -u +%Y%m%dT%H%M%SZ).tar"
sudo systemctl stop pqbot.service
sudo sh -c 'umask 077; tar -C / -cf "$1" var/lib/pqbot etc/pqbot' sh "$backup"
~~~

备份成功后将 current 原子切到已安装的候选版本。若备份失败，先启动原服务。以下假定 release 为新版本的完整提交号，且对应目录已准备好。

~~~sh
sudo test -r "/opt/pqbot/releases/$release/src/panel.ts" &&
  sudo ln -sfn "releases/$release" /opt/pqbot/current.next &&
  sudo mv -Tf /opt/pqbot/current.next /opt/pqbot/current &&
  sudo systemctl start pqbot.service
~~~

用另一个终端持续检查同机测试站点。启动后检查 sudo systemctl is-active pqbot.service、sudo journalctl -u pqbot.service -n 30 和面板 HTTPS 登录，刷新到预期的 QQ 状态。若服务反复重启、面板返回 502、登录或状态检查失败，切回记录的发布号。

~~~sh
sudo systemctl stop pqbot.service
sudo test -r "/opt/pqbot/$previous/src/panel.ts" &&
  sudo ln -sfn "$previous" /opt/pqbot/current.next &&
  sudo mv -Tf /opt/pqbot/current.next /opt/pqbot/current &&
  sudo systemctl start pqbot.service
~~~

版本回滚继续使用现有持久化目录。如果升级修改了数据格式且旧版无法读取，停服务，将现有 /etc/pqbot 和 /var/lib/pqbot 分别移动到同父目录下的独立私有路径，再从升级前备份恢复。

~~~sh
sudo tar -tf "$backup"
sudo tar -C / --extract --preserve-permissions --file "$backup"
sudo systemctl start pqbot.service
~~~

恢复后检查配置和面板密钥的属主、权限，使用恢复的密钥重新登录。如果启用了记忆，在可丢弃的备份副本上检查 SQLite 的 PRAGMA integrity_check，并用受控账号检查一条已知记录。确认同机站点仍能访问，再将故障版本目录和恢复前副本按实际保留策略处理。

## 在隔离 Linux 环境复验

使用可丢弃的 Debian/Ubuntu 实例，要求 systemd 为 PID 1、root 可创建网络命名空间，且已安装 Node.js、npm、Nginx、curl、OpenSSL、iproute2。先用普通用户安装依赖，随后用 root 运行已经审阅的工作树脚本。

~~~sh
npm ci --ignore-scripts
npm run check
sudo unshare --net -- bash deploy/rehearse.sh
~~~

演练在只有回环的网络命名空间中启动临时 systemd 服务、Nginx、同机 HTTPS 测试站点和合成 QQ 网关。两个保留的 .test 域名由 curl 的 --resolve 映射，证书在演练时生成并由 curl 显式校验。脚本检查登录、退出、跨来源拒绝、回环监听、真实 SDK 的 READY、断线和 RESUMED、进程重启后的新 QQ 会话、旧 Cookie 失效、损坏发布的 502、切回旧版和私有备份恢复。恢复检查包括 SQLite 完整性和备份前的合成记录。演练期间持续请求同机 HTTPS 站点。退出时清理专用文件、进程、账号和临时单元。
