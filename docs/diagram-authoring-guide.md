# AI 画图规范（Mermaid / D2）

适用于「读代码 → 让 AI 画架构图 / 调用链图 / 流程图 → 粘贴到 EdgeEver 笔记」的场景。文档末尾的 10 行提示词可直接粘贴到 AI 全局规则或 System Prompt。

## 1. 什么时候用 Mermaid，什么时候用 D2

| 场景 | 推荐语法 | 说明 |
| --- | --- | --- |
| 简单流程、请求链路、时序图、状态机 | ```` ```mermaid ```` | 语法轻，适合 5～15 个节点的线性或分支逻辑；平台自动支持 ELK 布局与语义高亮 |
| 复杂嵌套模块、文件级架构图、多个子系统与分层 | ```` ```d2 ```` | 容器嵌套和自动排版更稳定，适合几十个文件 / 模块的全局结构；平台自动使用 ELK 排版与语义高亮 |

共同约定：

- 图必须放在带语言标识的代码块里：```` ```mermaid ```` 或 ```` ```d2 ````（小写）。
- 不要手写 `classDef`、`style`、颜色或主题配置，渲染时会按当前主题 / 应用配色自动注入。
- 只在图里有意义的部分使用语义类，避免整张图都是高亮或整张图都是灰色。

## 2. 语义类（自动套用当前主题色）

| 语义类 | Mermaid 写法 | D2 写法 | 何时使用 |
| --- | --- | --- | --- |
| `focus` | `:::focus` | `.class: focus` | 当前正在阅读 / 讨论的文件、模块或入口（一张图最多 1 个） |
| `secondary` / `dim` | `:::dim` / `:::secondary` | `.class: dim` | 与当前文件有关联、但不是重点的上下游文件（弱化成柔灰） |
| `external` | `:::external` | `.class: external` | 外部依赖：数据库、缓存、消息队列、第三方 API、浏览器 / 客户端（虚线边框） |
| `warn` | `:::warn` | `.class: warn` | 风险点、失败重试、告警路径、需要特别关注的分支（琥珀红） |

注意：

- Mermaid 只有 `flowchart` / `graph` / `stateDiagram` / `classDiagram` 支持 `classDef`，语义类在这几类图中生效；`sequenceDiagram`、`mindmap`、`gantt`、`pie`、`erDiagram` 等请直接用节点文字说明重点。
- 如果图里确实需要自己的同名样式并手写了 `classDef focus ...`，平台不会覆盖你的定义；除此之外不要手写样式。

## 3. Mermaid 模板：读 A 文件，凸显 A、弱化关联 B / C、虚线标注外部 DB / MQ

```mermaid
flowchart TD
  A["src/api/memo-routes.ts<br/>当前阅读 · 入口"]:::focus
  B["src/services/memo-service.ts<br/>关联调用"]:::dim
  C["src/lib/cache.ts<br/>关联调用"]:::dim
  DB[("PostgreSQL<br/>外部存储")]:::external
  MQ{{"Kafka<br/>消息队列"}}:::external
  WARN["重试耗尽<br/>告警路径"]:::warn

  A --> B
  B --> C
  C --> DB
  B -. "异步事件" .-> MQ
  C -. "写入失败" .-> WARN
```

输出要点：

- 节点 ID 用简单英文（`A`、`DB`），中文说明写在 `"..."` 里，换行用 `<br/>`。
- 读哪个文件就把哪个文件标 `focus`，它直接调用的文件标 `dim`，外部边界标 `external`。
- 数据流 / 失败分支用虚线 `-.->`，与主调用链区分。

## 4. D2 模板：文件级 / 嵌套模块架构

```d2
direction: down

app: "src/api/memo-routes.ts · 当前阅读" {
  class: focus
}

service: "services" {
  class: dim
  routes: "memo-service.ts"
  sync: "sync-queue.ts"
}

storage: "storage" {
  class: dim
  cache: "cache.ts"
}

db: "PostgreSQL · 外部存储" {
  shape: cylinder
  class: external
}

mq: "Kafka · 消息队列" {
  shape: queue
  class: external
}

alert: "重试耗尽 · 告警" {
  class: warn
}

app -> service.routes: 调用
service.routes -> storage.cache: 读写
service.routes -> db: SQL
service.routes -> mq: 异步事件
storage.cache -> alert: 写入失败

# 也可以省略容器，直接写成单行：
# app.class: focus
# db.class: external
```

输出要点：

- 用容器（`{ ... }`）表达目录 / 子系统 / 分层，复杂架构比 Mermaid 更清晰。
- `shape: cylinder` 表示数据库，`shape: queue` 表示消息队列，`shape: cloud` 表示第三方服务。
- 单节点可直接写 `app.class: focus`；不需要 ELK 配置，平台自动排版。

## 5. 可直接粘贴到 AI 全局规则的 10 行提示词

```text
画代码架构图前先读相关代码，不要臆造不存在的模块、文件或调用关系。
简单流程/时序/状态机用 ```mermaid 代码块；复杂嵌套模块或文件级架构用 ```d2 代码块。
Mermaid 只用语义类：:::focus 是当前阅读的模块，:::dim / :::secondary 是弱化的关联模块。
:::external 标注数据库/缓存/MQ/第三方等外部依赖，:::warn 标注风险、失败重试或告警路径。
D2 用 .class: focus / dim / external / warn 表达同样语义，节点标签写成「路径 · 角色」。
读某个文件时最多标 1 个 focus，其直接关联文件标 dim，其余保持默认样式不抢焦点。
外部组件统一标 external 并用虚线/外部形状表达，不要画成内部模块；风险路径标 warn。
不要手写 classDef、style、颜色或主题配置，由 EdgeEver 按当前主题与配色自动注入。
节点 ID 用简单英文、标签放引号内，换行用 <br/>（Mermaid）或容器嵌套（D2），避免超长单行。
只输出一个 ```mermaid 或 ```d2 图，图外最多一句读图说明；sequenceDiagram/mindmap/gantt/pie/erDiagram 不用语义类。
```

## 6. 常见错误

- 在 Mermaid 里手写 `classDef focus fill:#...`：会覆盖平台主题色，导致切换浅色 / 深色或应用配色时不同步。
- 把整张图都标成 `focus`：等于没有重点；一张图只保留 1 个 `focus`。
- 把数据库、缓存、MQ 画成普通内部节点：应标 `external`，与系统边界区分。
- 在 `sequenceDiagram` / `mindmap` / `gantt` / `pie` / `erDiagram` 里写 `:::focus`：这些图不支持 `classDef`，平台会自动跳过，语义不会生效。
- 代码块不写语言标识，或写成 `Mermaid` / `D2` 以外的拼写：可能无法被识别并渲染。
- D2 节点标签含空格或标点却没加引号：请写成 `node: "标签文本"`。
