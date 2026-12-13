# Issue tracker: GitHub

PQbot 的规格和任务都在 [ATRI-KWAII/PQbot](https://github.com/ATRI-KWAII/PQbot/issues)。使用 gh CLI。在分叉仓库中显式指定目标，首次写入前核对 `gh repo view --json nameWithOwner`。不要把项目任务发到技能仓库。

| 操作 | 命令 |
| --- | --- |
| 查任务、正文和评论 | `gh issue view <n> --json number,title,body,labels,comments` |
| 列举候选工作 | `gh issue list --state open --label ready-for-agent --limit 100` |
| 发布规格 | `gh issue create --title "..." --body-file <spec> --label ready-for-agent` |
| 发布子任务 | `gh issue create --parent <parent> --title "..." --body-file <body> --label ready-for-agent` |
| 添加原生依赖 | 创建时加 `--blocked-by 2,4` 或用 `gh issue edit <child> --add-blocked-by <blocker>` |
| 关联已有子任务 | `gh issue edit <parent> --add-sub-issue <child>` |
| 尚未完成的阻塞项 | `gh issue view <n> --json blockedBy --jq '[.blockedBy.nodes[] | select(.state == "OPEN")]'` |
| 记录验收或调整标签 | `gh issue comment <n> --body-file <body>`、`gh issue edit <n> --add-label <label>` |

优先选择没有未完成阻塞项且无人负责的子任务。父 Issue 汇总范围，拆票时保持其正文与状态。关闭任务前留下验证方式、结果和未验证项。

旧版 gh 可通过 `gh api` POST 到 `repos/ATRI-KWAII/PQbot/issues/<parent>/sub_issues` 传 `sub_issue_id`，或向 `issues/<child>/dependencies/blocked_by` 传 `issue_id`。参数使用子任务或前置任务的数据库 id，可通过 `gh api repos/ATRI-KWAII/PQbot/issues/<n> --jq .id` 获取。仅当平台不支持原生关系时才退回正文引用。

## Pull requests as a triage surface

**PRs as a request surface: no.**
