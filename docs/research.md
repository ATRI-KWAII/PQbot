# 首版接入调研

这些链接是开发入口。平台实际可用范围需要用部署者自己的应用验证。请勿把真实回调或管理员资料贴入公开 Issue。

## QQ

- [腾讯接入指南](https://bot.q.qq.com/wiki/)和[官方 Agent 指南](https://bot.q.qq.com/wiki/agent-qqbot/)用于核对创建、连接、群消息范围和主动发言。分别测试仅 @、全量以及主动消息关闭三种配置。
- [单聊事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_message_create.html)、[群 @ 事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_at_message_create.html)与[群全量事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_message_create.html)要分别采样。用合成标识重建样本，对照引用和附件缺省场景。
- [唯一身份机制](https://github.com/tencent-connect/bot-docs/blob/main/docs/develop/api-v2/dev-prepare/unique-id.md)解释 AppID 和群的作用域。群主身份不能替代主人绑定，无需获取真实 QQ 号码。
- [运营规范](https://bot.q.qq.com/wiki/business/)尤其是 5.10 和 11。核验数据接收、第三方服务处理、停用、删除和备份策略。群消息接收开关不自动提供长期存储或向模型外发的授权。

## SDK 与模型

- [腾讯官方 Node.js SDK](https://github.com/tencent-connect/qqbot-nodejs)负责协议层。先做无网络回放，再在获准测试群中对照实际事件和可见回包。
- [Pi Agent Core](https://www.npmjs.com/package/@earendil-works/pi-agent-core) 与 [Pi AI](https://www.npmjs.com/package/@earendil-works/pi-ai)使用锁文件中的版本。依赖测试以原生循环和内存模型展示当前调用方式，升级时以安装包声明和测试为准。
- [DeepSeek API](https://api-docs.deepseek.com/)用于核对可用模型、工具调用及用量。真实部署前单独核验服务条款与数据处理范围。图片能否解读取决于获准模型的实际能力。

## 测量计划

构造相同发言量下的两个回放集，一个以短时重复消息为主，一个包含多人交错、旧引用和被打断的问题。比较选中消息数、模型输入量、工具调用、错误接话与恢复问题的表现。记录具体模型和配置，保留合成样本，不用真实成员档案做公开基准。
