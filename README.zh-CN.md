# agenteval

[English](README.md) · 简体中文

> 本文译自 [README.md](README.md)（`1bcf751`）。两者不一致时，以英文版为准。

[![npm](https://img.shields.io/npm/v/@57block/agenteval)](https://www.npmjs.com/package/@57block/agenteval)

为 AI 工作流的每个步骤选出合适的模型（或 agent，或两者的组合），并给出你可以核查的证据。

你给 agenteval 一个任务：一些测试输入、要比较的候选，以及评判方式。它会让每个候选跑完每个输入，用确定性校验和（可选的）评审模型给结果打分，然后告诉你该用哪个候选、为什么、花了多少钱，以及哪些情况它没能观察到。

- **比较**：在同一个提示词上比较多个模型，在同一项工作上比较多个编程 agent，或者让一个 agent 换用多个模型来比较。
- **打分**：用你写的校验（任何以 0 或 1 退出的程序）、TypeScript 编译，和/或来自另一家厂商的评审模型。
- **决策**：依据明确的门槛和运行模式（`lowest-cost`、`highest-assurance` 等），而不是凭眼睛看排行榜。
- **验证工作流**：把步骤串联起来，再把每个步骤的选型与单一模型基线做端到端对比。
- **保留证据**：每次运行都会在任务旁边写下分数、成本、缺口，以及一个自包含的 `report.html`。本地看板可以浏览这些结果。

<a id="where-to-start"></a>

## 从哪里开始

| 你想 | 这样做 | 需要 |
|---|---|---|
| 看看一个完成的评估是什么样子 | 在克隆的仓库里：`agenteval dash --workspace datasets`（[数据集](#datasets)） | 什么都不需要：不用 key，不花钱 |
| 为你自己的决策构建一个评估 | `agenteval install-skill`，然后在 Claude Code 里运行 `/agenteval-new-task`（[用 Claude Code 构建任务](#build-a-task-with-claude-code)） | Claude Code；只有在你决定运行时才需要 key |
| 一分钟内试用这个工具 | `agenteval init my-task && agenteval run my-task --yes --html`（[快速开始](#quick-start-free-offline)） | 什么都不需要：离线、免费 |
| 手写一个任务，一个文件一个文件地写 | [教程](#tutorial-compare-two-models-on-your-own-prompt) | 一个 OpenRouter key，花费不到一美分 |
| 为同一个模型在多个提示词或多个服务商之间做选择 | [在同一个模型上比较提示词](#comparing-prompts-on-one-model)、[直接调用服务商](#calling-a-provider-directly) | 每条路由各一个 key |

无论走哪条路径：`agenteval plan <task>` 和 `agenteval check-task <task>` 都是免费的，会在产生任何计费之前告诉你一次运行会做什么；不带 `--yes` 的 `agenteval run` 也只会打印这份预览。

<a id="install"></a>

## 安装

以 [`@57block/agenteval`](https://www.npmjs.com/package/@57block/agenteval) 发布在 npm 上。需要 Node.js 22 或更高版本。

```bash
npm install -g @57block/agenteval   # 安装 `agenteval` 命令
agenteval --version
```

也可以不安装：`npx @57block/agenteval <command>`。要更新，重新执行一次安装；要卸载，运行 `npm uninstall -g @57block/agenteval`。

<a id="api-key"></a>

### API key

默认通过 [OpenRouter](https://openrouter.ai) 调用模型，只需要一个 key：`OPENROUTER_API_KEY`。只有调用模型的任务才需要它；`plan`、`init` 和离线任务从不调用模型。候选也可以用对应服务商的 key 直接调用 Anthropic、OpenAI 或兼容 OpenAI 的服务器（见[直接调用服务商](#calling-a-provider-directly)）。

```bash
export OPENROUTER_API_KEY=sk-or-...                   # 当前 shell
echo 'export OPENROUTER_API_KEY=sk-or-...' >> ~/.zshrc  # 之后每个新 shell
echo 'OPENROUTER_API_KEY=sk-or-...' > .env.local       # 仅当前目录
```

环境中已设置的变量优先于 `.env.local`；`.env.local` 从你运行命令的目录读取。不要把 `.env.local` 提交到 git（`echo .env.local >> .gitignore`）。检查 key 是否可用：`agenteval models <task>` 会给每个模型发一个很小的请求（不到一美分）；`--catalog-only` 不需要 key，只检查模型 id 和价格。

agent 候选自己的 key（例如 Claude Code 用的 `ANTHROPIC_API_KEY`）由 agent 读取，而不是 agenteval。在宿主机上，它继承你的环境；在容器里，要在 spec 中写明：`env: { ANTHROPIC_API_KEY: "" }`（`""` 表示透传宿主机上的值）。

<a id="quick-start-free-offline"></a>

## 快速开始（免费、离线）

```bash
mkdir my-evals && cd my-evals

agenteval init my-task              # 创建 tasks/my-task/，可直接运行
agenteval plan my-task              # 一次运行会做什么、大约花多少——不用 key，不调用模型
agenteval run my-task --yes --html  # 运行
agenteval dash                      # 在 http://127.0.0.1:4173 浏览任务和运行
```

生成的任务比较两个本地替身命令，并用 TypeScript 编译给它们打分，所以不花钱。运行结束时会打印证据写到了哪里——打开那里的 `report.html`，或者用看板查看。

<a id="a-real-one-about-a-cent"></a>

### 真实的一次（大约一美分）

```bash
export OPENROUTER_API_KEY=sk-or-...
agenteval init real --models        # 两个便宜模型、一个 tsc 门槛、一个评审
agenteval run real --yes --html
```

两个不同厂商的模型编写同一个小函数；`tsc` 对它们写出的代码设门槛，再由第三家厂商的评审模型比较能编译通过的那些。推荐结果来自门槛和运行模式（这里是最低成本）；评审的偏好会并列报告，两者不一致时报告会指出。预算上限为 $0.05。

接下来，编辑 `tasks/<name>/spec.yaml`：换模型或换成你自己的 agent，增加输入，提高试验次数。见[编写任务](#writing-a-task)。

<a id="build-a-task-with-claude-code"></a>

## 用 Claude Code 构建任务

要得到一个值得信任的评估，最快的方法是让 Claude Code 和你一起构建。`agenteval install-skill` 会把 `/agenteval-new-task` skill 加到你的工作区；这个 skill 会向你提问、写出文件，并在产生任何计费之前用免费检查验证任务。

```bash
mkdir my-evals && cd my-evals        # 或者你的项目：任何目录都可以
agenteval install-skill              # 添加 .claude/skills/agenteval-new-task/
claude                               # 在这里打开 Claude Code
```

然后在 Claude Code 里，从你要做的决策开始：

```
/agenteval-new-task which model should triage our support tickets, and is a cheaper one good enough?
```

接下来会发生的事：

1. **决策。** 用一句话说明这个任务为哪个选择提供依据、一个输入是什么、一个候选是什么（一个模型，或一条 agent 命令）。
2. **输入。** 它会先要真实案例（日志、过去的失败、你写的案例），只根据你给的示例合成新输入。你逐个阅读每个输入并确认。
3. **怎样判定对错。** 一个校验脚本、它必须通过的参考答案，以及在脚本看不出质量的地方使用评审。它会运行 `agenteval check-task`，展示校验给真实答案打分的结果；你再次确认。
4. **候选、门槛、预算。** 然后是计划、成本，以及一个问题：要运行吗？没有你的同意，不会产生任何计费。

最后你会得到 `tasks/<name>/`（spec、输入、校验、参考答案、评分标准），运行之后还会得到一份报告，开头说明这个任务评估的是什么。准备三到五个真实示例，再用一句话说明什么让一个案例变难；正是这些让任务的数字有价值。如果是流水线（*每个阶段该用哪个模型？*），直接说明：skill 会一次构建一个步骤，每个步骤各自确认。

这个 skill 是一份副本：升级 agenteval 之后，运行 `agenteval install-skill --force` 获取新版本（这会覆盖你对副本做的任何修改）。

<a id="tutorial-compare-two-models-on-your-own-prompt"></a>

## 教程：在你自己的提示词上比较两个模型

这一节从零构建一个任务：两个模型分别总结两段短文本，你写的校验脚本会拒绝过长的总结，评审再比较剩下的。一次运行的花费远低于一美分。下面每个文件都是完整的——先原样复制，再修改。

```
my-evals/
  tasks/summary/
    spec.yaml            运行什么、如何决策
    prompts/summary.md   提示词；{{input}} 会被替换为每个输入
    inputs/release.txt   测试用例 1
    inputs/incident.txt  测试用例 2
    rubrics/summary.md   评审比较什么
    checks/length.mjs    通过/失败门槛
```

`prompts/summary.md`：

```
Summarise the text below for a busy reader in at most three sentences.
Keep every number that matters. Reply with the summary only.

{{input}}
```

`inputs/release.txt` 和 `inputs/incident.txt` 各放一段文本——粘贴任何你喜欢的段落即可。每个输入是一个测试用例，每个候选都要回答每个输入。

`rubrics/summary.md`——评审比较的每个维度各占一个编号条目；加粗的名称必须与 spec 中的 `judged_dimensions` 一致：

```markdown
# summary rubric

Judge two summaries of the same text.

1. **faithfulness** — says nothing the text does not; numbers are right.
2. **coverage** — keeps what a busy reader needs: the main change or event,
   its impact, and the key numbers.
3. **concision** — no filler; shorter wins when both are equally faithful
   and complete.
```

`checks/length.mjs`——在每次试验的工作目录中运行，其中 `output.txt` 是候选的回答。退出码 0 表示通过，退出码 1 表示该候选失败；它打印的 JSON 会作为证据保留：

```js
import fs from "node:fs";

const text = fs.readFileSync("output.txt", "utf8").trim();
const words = text.split(/\s+/).filter(Boolean).length;
const sentences = text.split(/[.!?](?:\s|$)/).filter((s) => s.trim()).length;
const ok = text.length > 0 && words <= 80 && sentences <= 3;

console.log(JSON.stringify({
  evidence: `${sentences} sentence(s), ${words} words`,
  ...(ok ? {} : { reason: "longer than three sentences or 80 words" }),
}));
process.exit(ok ? 0 : 1);
```

`spec.yaml`：

```yaml
protocol_version: "0.3"
run_name: summary
budget_usd: 0.05                  # 整次运行的硬性上限

workflow:
  control_candidate: deepseek-flash
  steps:
    - id: summarise
      version: "1"
      producer: prompt            # 把 prompt_file 发给每个模型
      prompt_file: prompts/summary.md
      rubric_file: rubrics/summary.md
      test_set:
        id: summaries-v1
        inputs: [release, incident]         # inputs/release.txt、inputs/incident.txt
      candidate_ids: [deepseek-flash, gpt-5-nano]
      required_checks: [length]
      judged_dimensions: [faithfulness, coverage, concision]
      success_criteria:
        mandatory_checks: all     # 所有必过校验都通过时，一次试验才算成功（步骤有必过校验时的默认值）
      operating_mode: lowest-cost # 在通过门槛的候选中选最便宜的
      eligibility:                # 门槛：低于任何一项就出局，并给出原因
        minimum_reliability: 1.0
        minimum_required_check_pass_rate: 1.0
      maximum_completion_time_seconds: 120

candidates:
  - id: deepseek-flash
    model: deepseek/deepseek-v4-flash
    provider_route: openrouter
  - id: gpt-5-nano
    model: openai/gpt-5-nano
    provider_route: openrouter

evaluators:
  required_checks:
    length:
      kind: command
      argv: [node, checks/length.mjs]
      version_files: [checks/length.mjs]    # 修改校验会改变它的版本
      timeout_seconds: 30
  judge:
    model: google/gemini-2.5-flash          # 必须是第三家厂商
    provider_route: openrouter
    rubric_file: rubrics/summary.md
    methods: [pairwise-swap]                # 两两对比，正反两种顺序各比一次

execution:
  trials_per_case: 1
  concurrency: 2

x-harness:                                  # 必填；重复一遍 producer
  producer: prompt
  prompt_file: prompts/summary.md
```

然后在 `my-evals/` 目录下：

```bash
agenteval models summary --catalog-only   # 模型 id 对不对？免费
agenteval plan summary                    # 4 次生成、4 次评审调用、$0.05 上限；免费
agenteval run summary --yes --html        # 计费：远低于一美分
```

你会得到：每个模型回答每个输入；`length` 对每个回答判定通过或失败；评审在每个输入上比较两个模型的回答；推荐结果是通过所有门槛的模型中最便宜的那个。终端最后会输出类似这样的表格

```
  candidate       success  check  duels     cost    p50
  deepseek-flash      2/2    2/2    1/2  $0.0001   4.8s
  gpt-5-nano          2/2    2/2    0/2  $0.0010  12.6s
  → deepseek-flash (directional) · total $0.0052
```

——`success` 是通过校验的试验数，`duels` 是两两对比中的胜场，`cost` 是每次成功的生成成本。打开它打印出的运行目录里的 `report.html`，或者运行 `agenteval dash`。[解读一次运行](#reading-a-run)解释了其中的术语。

如果想只让评审来决定，见[仅评审打分](#judge-only-grading)。如果想把你自己的程序作为候选放进来，见[命令候选](#command-candidates)。
<a id="samples"></a>

## 示例

本包自带八个示例任务。把其中一个（或全部）复制到你的工作区，然后按名字运行：

```bash
mkdir -p tasks
cp -R "$(npm root -g)/@57block/agenteval/examples/tasks/custom-check" tasks/   # 复制一个
cp -R "$(npm root -g)/@57block/agenteval/examples/tasks/"* tasks/             # 或全部八个
agenteval ls                                                        # 查看你现在有哪些任务
agenteval run custom-check --yes --html
```

复制之后，它们的运行记录会留在你的工作区，而不是全局安装目录里。

| 示例 | 演示内容 | 需要 | 成本 |
|---|---|---|---|
| `custom-check` | 用你自己的校验脚本打分；把任意程序包装成候选 | 无 | 免费 |
| `chain-offline` | 一个两步工作流及其端到端验证 | 无 | 免费 |
| `docker-sandbox` | 同一个 agent 分别在 Docker 容器里和宿主机上运行；每次试验都记录是哪一种 | Docker 正在运行 | 免费 |
| `compare-models` | 两个真实模型，一个确定性门槛加一个两两对比评审 | `OPENROUTER_API_KEY` | 上限 $0.50 |
| `compare-prompts` | 一个模型配三种提示词（步骤自带的、候选自己的 `prompt_file`、一个 `system`），在八份 changelog 上运行，按评审偏好选择 | `OPENROUTER_API_KEY` | 上限 $3 |
| `compare-agents` | Claude Code、OpenCode 和 pi 做同一个编程任务，用行为测试打分 | 这三个 agent 及其 key；评审需要 `OPENROUTER_API_KEY` | agent 由各自的服务商计费；评审上限 $1 |
| `compare-agent-models` | 一个 agent（OpenCode）配三个模型：固定 agent，只看模型的影响 | OpenCode；`OPENROUTER_API_KEY` | 由 OpenRouter 计费；评审上限 $1 |
| `compare-setups` | 具体的 agent + 模型组合正面对比 | 这三个 agent 及其 key；`OPENROUTER_API_KEY` | agent 由各自的服务商计费；评审上限 $1 |

运行会计费的示例之前，先看一看，这两步都免费：

```bash
agenteval models compare-models --catalog-only   # 列出的每个模型 id 及其价格
agenteval plan compare-models                    # 要调用多少次、大约花多少，以及预算上限
```

agent 类示例会**在你的机器上以无沙箱方式**运行这些 agent。请先阅读它们 `spec.yaml` 中的警告，并查看[安全](#safety)一节。agent 在自己的服务商那里的花费，agenteval 看不到，也不计入它的预算。

<a id="datasets"></a>

## 数据集

仓库（不是 npm 包）在 [`datasets/`](datasets/README.md) 中提供四个评估数据集：Medicare 理赔拒付、KYC 受益所有人、合同条款，以及 agb 自己的流程。每个数据集都有答案表；在由规则决定答案的地方，还附有背后的规则；另外各有一次已完成的运行，所以你不用付费跑一次就能查看结果。在克隆的仓库中：

```bash
agenteval dash --workspace datasets        # 浏览这四个数据集及其报告
open datasets/tasks/*/runs/*/report.html   # 或直接打开报告
```

[`datasets/README.md`](datasets/README.md) 说明了每个数据集评估什么、答案从哪里来，以及它的运行发现了什么。

<a id="code-review"></a>

## 代码评审

`agenteval code-review` 从一个仓库自身的历史中构建数据集，用来评估代码评审者：带着 bug 上线、后来被某个提交修复的 PR（escaped，漏网），以及没有任何修复追溯到 bug 的 PR（clean，干净）。它只读取克隆的仓库，从不写入。条目和问题发现（findings）的格式见 [docs/design/code-review.md](docs/design/code-review.md)。

```bash
agenteval code-review mine ~/src/app --since 2025-06-01 --github owner/app --out mined
# 阅读 mined/candidates.md；在 mined/candidates.json 中设置 "confirmed": true|false
agenteval code-review pick-clean ~/src/app --mined mined --count 20 --out mined
agenteval code-review build ~/src/app --mined mined --clean mined --task tasks/app-review \
  --pin-files main CLAUDE.md docs/review   # 可选：在每个 fixture 中放入相同的仓库规则
```

- **`mine`**：在分支的 first-parent 历史上运行 SZZ。对每个修复提交（`fix:`、`fix(scope):` 或 `--fix-pattern`），它从代码文件（不含测试、文档、数据和 lockfile）中删除的行，会在其父提交上用 `-w -M -C` 做 blame。满足以下条件时保留这一对：修复删除的行数不超过 `--max-removed-lines`（40）；某一个提交拥有至少 `--min-owner-share`（0.6）的被 blame 行；该提交不是 `chore`/`style`/`ci`；并且它与修复是通过不同的 PR 合入的。`--github` 用 `gh api` 把提交映射到 PR；不加它时，每个提交自成一个单元。输出 `candidates.json`（每个被 blame 的提交，以及每个被丢弃的修复的原因）和 `candidates.md`（确认时阅读的表格）。重新挖掘会保留 `confirmed` 标记（已标记但不再找到的对会被报告出来，之前的文件保存为 `candidates.previous.json`）。`--prescreen MODEL`（`--prescreen-limit N`）会让一个模型判断每个候选是否是真实缺陷：这只是给阅读者的初筛，绝不作为标签。
- **`pick-clean`**：在挖掘窗口内、没有被任何扫描到的修复 blame 过的已合并 PR，去掉机器人、日常维护和 escaped 的 PR，用种子抽取（`--seed`，记录在 `clean.json` 中），并按改动行数与已确认的 escaped PR 做规模匹配。clean 只表示“没有修复追溯到它的 bug”：它的度量应读作每个 clean PR 的缺陷声明数，而不是误报率。
- **`build`**：每个 PR 生成一个条目，写入 `<task>/items.jsonl` 和 `<task>/fixtures/<id>/`：`repo.bundle`（PR 的 base 作为根提交，加上 PR 的提交，不含其 head 之后的任何内容，因此修复不可见）和 `pr.json`。只有 `"confirmed": true` 的会被纳入；`--include-unconfirmed` 会加入未审核的（不包括初筛为 `not_defect` 的），并在其来源信息中注明。候选的 `label` 还可以写 `"knowable": true|false`（评审者能否仅凭 PR 本身发现？），这会给条目打上 `knowable`、`not-knowable` 标签，或在其各个缺陷不一致时打上 `partly-knowable`，让报告把它们分开统计；当设置 `confirmed` 的不是人时，可以写 `"confirmed_by": "<who>"`，这样条目的来源信息显示 "confirmed by <who>"，而不是 "human-confirmed"。缺陷行是 PR head 中的行号。rebase、squash 和 merge-commit 方式的 PR 都能处理；GitHub 只列出了一部分的 PR，或其提交中不含引入缺陷的提交的 PR，会被跳过，原因写在 `code-review-build.json` 中；在 PR head 上找不到对应行的缺陷也一样（它们保留所属文件）。相同的输入产生相同的 fixture 字节：fixture 是试验身份的一部分，所以重建不会重跑试验。`pr.json` 取的是你构建时 GitHub 上该 PR 的标题、正文、创建时间和 base 分支。之后有人修改 PR 的标题或正文，下次构建时 fixture 就会改变，它的试验也会重新运行。如果这一点重要，请保留已构建的 `fixtures/`，不要重建。`--pin-files REV PATH...` 会把这些路径（文件或目录）按 REV 中的版本覆盖到每个 fixture 的每一棵树上，base 提交和 PR 提交都一样。这样，读取仓库规则（CLAUDE.md、CONTRIBUTING.md、评审指南）的评审者在每个条目上读到的都是今天的规则，而 PR 的 diff 不变。被固定的路径会整体替换，所以 REV 中已不存在的文件，在旧的树里也会消失。如果某个 PR 本身修改了被固定的路径，它的 diff 中这一部分会丢失；`code-review-build.json` 会把它列在 `pinned_edited` 下。

<a id="concepts"></a>

## 概念

- **工作区**：一个包含 `tasks/` 文件夹的目录。命令会从你当前所在的位置向上查找；找不到时，当前目录就是工作区。`--workspace DIR` 可以显式指定。
- **任务**：`tasks/<name>/`，自包含：`spec.yaml`，加上它引用的输入、提示词、评分标准、agent 和校验，以及它自己的 `runs/`。把这个目录复制到任何地方都能运行。
- **步骤**：被评估的一件事，例如“写发布说明”。一个任务有一个或多个步骤。
- **候选**：在一个步骤上参与比较的对象：一个模型（`model: vendor/name`），带有它的路由、设置，在提示词步骤上还可以有它自己的提示词；或者一个命令（`adapter: agent-cli`），例如 `claude -p` 或你自己的脚本。同一个模型配两个提示词，就是两个候选。
- **输入**：一个测试用例，`inputs/<id>.txt`。每个候选都会运行每个输入，各运行 `trials_per_case` 次。
- **必过校验**：决定成功或失败的确定性门槛：一次 `tsc` 编译，或你写的任何程序。
- **评审模型**：可选的模型，对输出做两两对比（两种顺序各比一次），和/或按评分标准打 1–5 分。
- **推荐**：按步骤给出：哪些候选通过了准入门槛，以及该步骤的 `operating_mode` 在其中选择哪一个。

<a id="commands"></a>

## 命令

每个命令都支持 `--help`。

| 命令 | 作用 | 需要 key 吗？ |
|---|---|---|
| `agenteval init <name>` | 创建一个可运行的离线任务（`--models`：用一个小的真实模型） | 否 |
| `agenteval ls` | 列出任务、它们的运行，以及这些运行的花费 | 否 |
| `agenteval check-task <task>` | 运行之前：这个任务能否区分对错？（输入、校验、候选） | 否 |
| `agenteval plan <task>` | 一次运行会做什么、大约花多少：生成次数、评审调用次数、预算 | 否 |
| `agenteval models <task>` | 检查每个模型 id 是否已上架、能否访问，以及价格 | 是（`--catalog-only`：否） |
| `agenteval run <task> --yes` | 执行（不加 `--yes` 只打印计划） | 任务调用模型时需要 |
| `agenteval review <run>` | 在看板中盲评一次运行；判定写入 `runs/<run>/reviews/` | 否 |
| `agenteval report <run>` | 重新渲染一次运行的 `report.html`（运行 id 或路径） | 否 |
| `agenteval summary <task\|run>... --out FILE` | 把多个任务放在一页上：每个任务的推荐，以及每个候选在每个任务上的试验（每次试验一个标记），并链接到每次运行的报告。任务指它最近一次完成的运行；工作流运行会为每个步骤加一行。不跨任务汇总任何数字，也不向任何运行写入内容 | 否 |
| `agenteval diff <before> <after>` | 两次运行之间结论是否变了：选型、谁进入或离开了门槛、每个通过率拆分为共有输入和新输入，以及哪些共有输入的结果翻转了：是同一个答案被判得不同，还是出现了新答案（`--step`、`--json`）；在看板中，在运行或任务页面上点 Compare | 否 |
| `agenteval calibrate <run> --labels FILE` | 评审模型的 1–5 分能否把人判为对的答案和判为错的答案分开：AUC 及基于输入重采样的 95% 区间，按评审维度和标签组分别给出，以及标签推翻校验结果的频率 | 否 |
| `agenteval replay <run>...` | 按基线规则（排行榜、加权成本、与最优相差 q 以内）重新决策已完成的运行，并把评分器错误归咎于模型；指出每个选择未通过的门槛 | 否 |
| `agenteval code-review mine\|pick-clean\|build` | 从仓库历史构建代码评审数据集：带着 bug 上线、后来被修复追溯到的 PR，规模匹配的 clean PR，以及它们的 fixture（[代码评审](#code-review)） | 只有 `mine --prescreen` 需要 |
| `agenteval install-skill` | 为 Claude Code 在此工作区添加 `/agenteval-new-task` skill | 否 |
| `agenteval dash` | 在 http://127.0.0.1:4173 上提供看板 | 只有从看板发起运行时需要 |

`<task>` 可以是工作区中的任务名（`my-task`）、任务目录（`./somewhere/my-task`），或 `spec.yaml` 的路径。

`run` 的常用选项：`--html`（写出 `report.html`）、`--json`（每行一个 JSON 事件，供脚本使用）、`--reuse`（复用相同的早期试验，而不是再付费跑一次；会整体复用，包括它们的校验结果，所以刚修改过校验后不要用）、`--concurrency N`。在交互式终端上，`run --yes` 会显示实时进度块；通过管道、重定向或加 `--plain` 时，每个事件打印一行。

`plan` 读取 spec 并计数；它不调用任何模型，也不需要 key。每个步骤输出：

```
▶ <task> / <step> [<producer>] — <candidates> candidates × <inputs> inputs × <trials> trials
  generations N · pairwise P pairs (2P judge calls, up to 3 attempts each) · absolute S calls
  judge <model> · concurrency C · budget $B
  benchmark <mode> · cache <mode> · directional yes|no
```

`pairwise off` 和 `absolute off` 表示不会调用评审。接着是根据这个任务以往的运行得出的预计花费：

```
  expected cost about $67 (likely $47 to $100)
    may reach its $50 budget before it finishes
    from 1468 earlier trial(s) of these candidates
```

每个候选和每个评审都按它以前在该步骤上的花费计算，串联任务的端到端两路也算在内。还没在某个步骤上跑过的模型，按其他候选在该步骤的 token 数和 OpenRouter 的公开价目表估算，只是粗略猜测，输出里会注明。没有任何记录可以估价的部分列在 `not included` 下，不会当成 $0：例如不上报花费的命令，或还没评过该步骤的评审。从没跑过的任务没有依据，可以先用少量输入跑一次。区间是按我们自己的历史运行定的，十次有九次落在里面；串联任务或以往试验很少时，区间会很宽，估算值可能差到两倍。真正的上限仍然只有 `budget_usd`。

退出码：`0` 完成 · `1` 失败 · `2` 用法错误 · `3` 已结束但不完整（被预算或连续错误中止；服务商让某个候选在某个输入上一次应答都没有，或打断了端到端的链；或机器休眠导致耗时不可靠）。

<a id="writing-a-task"></a>

## 编写任务

[教程](#tutorial-compare-two-models-on-your-own-prompt)里有一份完整的 spec；本节是参考。每次编辑后运行 `agenteval plan <task>`：它会验证 spec，并指出它拒绝的字段。

**在为一次运行付费之前**，先运行 `agenteval check-task <task>`。它不调用任何模型，也不需要 key。`--step ID[,ID]` 只检查这些步骤，这样就能像 `run --step` 构建串联那样，一次检查串联中的一个步骤：

- **输入**：统计数量，并标出空的或重复的输入。它还会告诉你在这个规模下，通过率可能因偶然因素波动多少。1 个输入 × 2 次试验时，波动约为 ±71 个百分点，所以尽量准备 10 个或更多输入。
- **校验**：给必过校验喂一个空答案，它必须失败；再喂一个正确答案，它必须通过。正确答案放在 `references/<input>/` 中，内容是一个好的候选会留下的文件，可附带一个可选的 `output.txt`；或者放在 `references/<input>.txt` 中，作为交付文本。如果校验让“什么都没有”通过，或拒绝了正确答案，就会阻止运行。
- **候选**：声明的脚本不存在时会阻止运行。不带 `image:` 运行的命令会收到警告，因为它能读取 `checks/`、`rubrics/` 和 `references/`。

有任何阻止项时，它以 1 退出；`--json` 会为脚本打印检查结果。

**用 Claude Code 构建任务。** `agenteval install-skill` 会添加 `/agenteval-new-task` skill，并把本 README 作为 `reference.md` 放在旁边；见[用 Claude Code 构建任务](#build-a-task-with-claude-code)。

**`plan` 强制执行的规则**

- `protocol_version`、`run_name`、`workflow`、`candidates`、`evaluators` 和 `execution` 是必填项。
- `protocol_version` 必须是 `"0.3"`，这是唯一接受的值。包描述中的 "v0.4" 指的是 agenteval 所实现词汇的那个协议；spec 中声明的值没有随之改变。
- 当校验决定了每个步骤时，可以省略 `evaluators.judge`。没有评审的 spec 不运行任何评审方法；如果某个步骤用 `judge-preference` 选择、声明了自己的 `judge` 块（`methods: []` 除外），或设置了 `workflow.e2e.judge`，这样的 spec 会被拒绝。对它的运行执行 `agenteval judge` 也会被拒绝。
- 评审模型的厂商（模型 id 中 `/` 之前的部分）必须与每个候选的厂商都不同，这样评审就无法偏袒自家厂商的输出。
- `x-harness.producer` 必填，且必须写明各步骤使用的 producer（见下文）；用 `producer: prompt` 时还需要 `prompt_file`。
- 步骤的 `required_checks` 引用在 `evaluators.required_checks` 下声明的校验，每个步骤最多一个。
- 候选 id 由你自己定；`candidate_ids` 中的每个 id 都必须在 `candidates` 下声明。

**Producer**：候选的答案如何产生：

- `prompt`：每个模型拿到 `prompt_file`，其中的 `{{input}}` 替换为输入的文本。它的回答就是交付物（校验目录中的 `output.txt`）。适用于用文本作答的模型。
- `codegen`：用于代码：要求模型在 ```` ```file:<name> ```` 块中给出文件，这些块会被解析出来写入磁盘，这样 `tsc` 校验就能编译它们。命令候选（见下文）也使用 `codegen`：它们留下的文件就是交付物。不需要 `prompt_file`。

**运行模式**：在通过所有门槛的候选中如何选择：`lowest-cost`（每次成功的成本最低）、`fastest-within-cost-ceiling`（在 `eligibility.cost_ceiling_per_success_usd` 以内中位耗时最短）、`highest-assurance`（成功率最高）、`judge-preference`（评审最偏好的）。

**准入门槛**：`minimum_reliability`（成功试验的占比）、`minimum_required_check_pass_rate`、`minimum_all_trials_pass_rate`、`maximum_p95_ms`。低于任一门槛的候选会被移除，报告会说明是哪个门槛、差了多少。

`minimum_all_trials_pass_rate` 就是 pass^k：*每次*试验都成功的输入占比。当 k 次中错一次就算答错时（安全、合规），在 `trials` 大于 1 的情况下使用它：一个在每个输入上 10 次对 9 次的候选，稳定性是 0.9，但 pass^2 接近 0.8。不声明就不启用。

**计分卡**：在步骤上设置 `decision: scorecard`（默认是 `pick`），会报告每个候选的结果，但不做选择：没有门槛、没有运行模式、没有提前停止。报告以计分卡开头：对每个候选，给出必过校验的通过率及其 95% 区间（按输入计）、校验的度量（如果校验声明了 `report`，则给出其核心数字）、成本和 p50/p95，覆盖全部输入，并按标签和划分分别给出；接着是逐输入对比，然后是每个失败的试验及校验给出的原因。`recommendation.json` 中为 `chosen: null`、`firmness: "scorecard"`，所有视图都显示 "no pick (scorecard)"。适用于还不是选择题的问题：例如每个提示词版本捕获漏网 bug 的频率，以及结果有多大噪声。计分卡步骤不能放在 `input_from` 串联中，因为串联给出的组合需要每个步骤都有选型。

<a id="calling-a-provider-directly"></a>

### 直接调用服务商

候选不只是一个模型 id：它的路由、设置和提示词都是它的一部分。同一个模型通过 OpenRouter 调用和通过它自己的 API 调用，是两个候选，因此可以比较它们的成本和延迟。

```yaml
candidates:
  - id: sonnet-or                       # 通过 OpenRouter（默认）
    model: anthropic/claude-sonnet-5-5
  - id: sonnet-direct                   # Anthropic 的 API；读取 ANTHROPIC_API_KEY
    model: claude-sonnet-5-5
    provider_route: anthropic
    price: { input: 2, output: 10, cache_read: 0.2, cache_write: 2.5 }
    generation_settings: { reasoning_effort: low }
  - id: gpt-direct                      # OpenAI 的 API；读取 OPENAI_API_KEY
    model: gpt-5.5
    provider_route: openai
    price: { input: 5, output: 30 }
  - id: deepseek-direct                 # 任意 Chat Completions 服务
    model: deepseek-v4-pro
    provider_route: openai-compatible
    base_url: https://api.deepseek.com/v1
    api_key_env: DEEPSEEK_API_KEY       # 不需要 key 的本地服务可省略
    price: { input: 1.6, output: 3.2 }
  - id: sonnet-terse                    # 同一模型的提示词变体
    model: anthropic/claude-sonnet-5-5
    prompt_file: prompts/summary-terse.md
    system: Answer in at most three sentences.
```

- **`price`**（美元/百万 token）在直连路由上必填：这些 API 只报告 token 数，不报告成本。成本记为 `estimated`。
- **`generation_settings`**：`temperature`、`max_tokens`、`top_p`、`seed`、`stop`、`reasoning_effort`（`low` … `max`）。只有声明了的设置才会发送。Anthropic API 不接受采样设置，所以 `temperature` 和 `top_p` 不会发往那里（`check-task` 会警告）；请改用 `reasoning_effort`。只有候选声明了 temperature 时，OpenAI 才会收到它。
- **`prompt_file` / `system`**：该候选自己的模板（覆盖步骤的模板），以及一个系统提示词。两者都是每次试验身份的一部分，所以 `--reuse` 绝不会把一个变体的输出提供给另一个变体。
- 评审模型也接受同样的 `provider_route`、`base_url`、`api_key_env` 和 `price`，跨厂商规则会从直连路由中读取厂商。只有在有东西调用评审时才需要它的 `price`：如果每个步骤都是 `methods: []`、没有 `judge-preference` 步骤、也没有端到端评审，那么直连路由上的评审可以不写。之后对已记录的运行执行 `agenteval judge` 时会要求提供。
- 评审的 `generation_settings` 只接受 `max_tokens` 和 `reasoning_effort`；它的采样由 harness 决定。除非 `max_tokens` 另有指定（此时对两者都生效），一次对比的回复最多可用 8000 token，一次打分最多 4000 token。推理模型可能把整个上限都花在思考上，最后什么都不返回：这样的回复不会重试，因为同样的上限还会再次截断它；失败的调用会指出需要调大的设置。

  ```yaml
  judge:
    model: google/gemini-2.5-pro
    generation_settings: { max_tokens: 32000, reasoning_effort: low }
  ```
- 绝不会把 key 发到 spec 没有指定的地方：在 `anthropic` 或 `openai` 路由上设置 `base_url`（即网关）时，需要显式的 `api_key_env`；会收到 key 的 `base_url` 必须是 https，回环地址除外。
- 直连路由的 key 未设置时，`check-task` 会阻止运行。`agenteval models` 只检查通过 OpenRouter 调用的模型。

<a id="comparing-prompts-on-one-model"></a>

### 在同一模型上比较提示词

提示词是候选的一部分，所以同一模型上的两个提示词就是两个候选，一次运行在它们之间选择的方式与在模型之间选择相同：必过校验把关，评审做对比。示例 `compare-prompts`（[示例](#samples)）就是在发布说明任务上这样做：八份 changelog，每份两次试验，上限 $3。

```yaml
workflow:
  steps:
    - id: prd
      producer: prompt
      prompt_file: prompts/prd.md             # 步骤的模板，供没有自己模板的候选使用
      candidate_ids: [prd-original, prd-flag-ambiguity, prd-system]
      operating_mode: judge-preference

candidates:
  - id: prd-original
    model: anthropic/claude-sonnet-5
  - id: prd-flag-ambiguity                     # 另一个模板，同一模型
    model: anthropic/claude-sonnet-5
    prompt_file: prompts/prd-flag-ambiguity.md
  - id: prd-system                             # 步骤的模板加一个系统提示词
    model: anthropic/claude-sonnet-5
    system: Before writing, list every ambiguity in the brief and say how you resolved it.
```

- 候选的 `prompt_file` 会替换该候选的步骤模板；`system` 随每次调用发送。两者都计入试验身份，所以 `--reuse` 绝不会把一个变体的输出提供给另一个；两者都未声明的候选，保持其旧试验所带的哈希不变。
- 只有提示词步骤（`producer: prompt`）接受候选级的 `prompt_file`；在 codegen 或 agent-cli 步骤上，`check-task` 会拒绝它。若想改变命令候选收到的指令，就把变体做成它自己的命令（第二个 `agents/` 脚本，或带另一个系统提示词的 `claude -p`），并声明为第二个 agent-cli 候选。
- 提示词、路由和设置可以同时变化：一个候选可以同时设置 `prompt_file`、`provider_route` 和 `generation_settings`，一次运行也可以把这类候选和普通模型混在一起。
- 一次运行的样子：sonnet-5 配三个提示词，在一个 PRD 任务的十份 brief 上运行，用 Gemini 做两两对比评审，花费 $3.02。要求标出每处歧义的模板以 8–0（2 平）胜过原版，以 5–0（5 平）胜过系统提示词变体；两个变体都以 10/10 通过校验，原版为 9/10。这次选型只有方向性：依据是评审偏好，且没有声明最小有意义差异。

<a id="importing-a-harbor-job"></a>

### 导入 Harbor 作业

一个已完成的 [Harbor](https://harborframework.com) 作业（每次试验一个 `result.json` 和 `agent/trajectory.json`）可以读取为一个带有一次运行的 agenteval 任务，无需重跑任何东西：

```bash
agenteval import-harbor ~/harbor-jobs/2026-10-27__14-22-13 --into tasks/tb-agents --html
agenteval report tasks/tb-agents <run>       # 或在看板中打开
```

Harbor 运行过的每个（agent, 模型）组合成为一个命令候选，每个 Harbor 任务成为一个输入，验证器的 reward 成为必过校验（`--threshold`，默认 1）。缺失的 reward 算作评估器错误，绝不算候选失败（Harbor 自己的均值把它算作 0）；Harbor 自身的异常（环境、验证器）属于基础设施问题，agent 的异常（超时、非零退出）算候选的问题。成本是 agent 报告给 Harbor 的数字，记为 `estimated`；轨迹用于填充 agent 活动表。选型使用普通的选择方式（`--mode`，默认 `highest-assurance`），并写入该任务的 spec，spec 中带有 `tasks/harbor-spike` 使用的 Harbor 包装器。自定义 Harbor agent 以它自称的名字（`agent_info.name`）命名，而不是它的导入路径。只要解决一个问题，这个任务就可以用 `agenteval run` 重新运行：目前 `check-task` 会阻止它，因为 `reward.mjs` 把 Harbor 从未启动的试验视为评估器错误（这是有意设计：缺失的 reward 绝不算候选失败），而预检要求空答案必须失败。

<a id="judge-only-grading"></a>

### 仅由评审打分

没有校验时，任何试验都无法判定成功或失败，结果是*未确定*，所以 `minimum_reliability` 和 `minimum_required_check_pass_rate` 门槛会移除所有候选。要让评审单独决定：

```yaml
      required_checks: []
      judged_dimensions: [faithfulness, coverage, concision]
      operating_mode: judge-preference   # 不设 eligibility，不设 success_criteria
# ...
evaluators:
  required_checks: {}
  judge: { model: google/gemini-2.5-flash, provider_route: openrouter,
           rubric_file: rubrics/summary.md, methods: [pairwise-swap] }
```

评审最偏好的候选会被推荐，`success` 列显示 `0/2`：没有校验，就没有任何东西被判定为对或错。这样的判定最多只有*方向性*。

<a id="human-review"></a>

### 人工评审

必过校验能说明一个答案是否正确，但不能说明两个正确答案中哪个更好。要回答这个问题，就在看板中盲评一次运行：

```yaml
evaluators:
  human:
    instructions: >-                        # 用大白话告诉评审人要做什么
      同一个产品的两份任务计划。你更愿意把哪一份交给团队？
    rubric_file: rubrics/review.md          # 每个评分点的含义，以及完整规则
    show: [".ab/tasks.json", "*.md"]        # 要对比的文件，位于每次试验的工作目录中
    dimensions: [coverage, granularity]     # 可选；默认为 judged_dimensions
```

```bash
agenteval review <run>                      # 打开看板的评审页面
```

这个页面是写给从没用过本工具的人看的。最上面是你写的 `instructions` 和评审方法，然后每屏显示一对：先是原始要求，再是两个候选的答案，分列左右。模型名称、成本、耗时、校验结果和输入的名称都不显示，在揭晓之前，服务器也不会发送候选名称。对每一对，评审人给出一个总体判定（左、右、差不多或都不合格）、可选的分维度判定，以及一条备注。快捷键：`a`/`b`/`t`/`x`，Enter 保存，`j`/`k` 在各对之间切换。这个页面单独显示，不带看板里通往该次运行的链接；页面自身的文字跟随 `instructions` 的语言，支持中文和英文。

- `instructions` 用评审人的语言写，一两句话即可：这两份答案是什么，要判断什么。不要写出候选的名字，也不要透露你的预期。以后改写它，不影响之前判定的可比性；修改评分标准则会产生新的评分标准版本。
- 每个维度旁边会显示评分标准里对它的说明，取自 `1. **名称** — …` 条目或 `## 名称` 小节，名称要和维度名一致。中文评分标准可以把维度名写在括号里：`1. **分类正确（grouping）** — …`，页面上显示为“分类正确”。缺少这段说明或没写 `instructions` 时，`check-task` 会给出警告。

每个判定在你给出时就会保存到 `runs/<run>/reviews/<you>-<hash>.jsonl`，每个评审人一个文件（hash 由名字算出）。重新加载后会从你停下的地方继续。一方未通过校验的对默认隐藏，勾选该选项后才显示。**揭晓每份是谁写的**会显示哪个候选是哪个，并让你的判定变为只读。

无论评审模型的 `pairing` 如何设置，评审页面都会提供每一对：只比较了部分对的评审模型，会在它比较过的那些对上与你的判定对照。

之后，`report.html` 和看板会显示 **Human win rate** 列。如果也运行了评审模型，还会显示评审与你一致的频率。一致率低于 90% 时，报告中的 `GAPS.md` 会把评审标为未校准。人工判定为报告提供参考，不会改变推荐。评审也适用于添加 `human` 块之前做出的运行：它读取任务当前的 spec，并在每个判定上记录评分标准的哈希。
<a id="command-candidates"></a>

### 命令候选

任何程序都可以参与比较：

```yaml
  - id: my-agent
    adapter: agent-cli
    cli:
      argv: [node, agents/run.mjs, "{{input}}"]
```

它在一个全新的空工作目录中运行。`{{input}}` 会被替换为测试用例（同时写入 `.eval-input.txt`），`{{workdir}}` 会被替换为工作目录的路径。它留下的文件就是它的交付物；如果没有留下文件，交付物就是它的 stdout，`kind: command` 校验会把它当作 `output.txt` 读取。在带校验的步骤上，如果命令没有留下任何可供校验读取的东西，就算没有完成（`malformed`，并附原因）：既没有文件，stdout 也为空；或者校验只读文件（`tsc`、`findings-match`）而它没有留下文件。它写到 stderr 的内容会保存在日志里，但绝不会被当作答案。它必须以 0 退出：非零退出会被记为一次失败的尝试（原因是退出码），即使它留下了文件。相对路径相对于任务目录解析。评审会读取它留下的每个文件；如果留下的是一整个项目，可以用 `evaluators.judge.show`（glob，如 `[README.md, "src/**"]`）把评审读取的内容、以及报告展示的内容限定在这些文件上，其中该测试用例的 fixture 里本来就有、命令也没有改动的文件不算在内。校验仍然拿到全部文件。使用 `x-harness: { producer: codegen }`。加上 `image:` 即可在 Docker 中运行（见[安全](#safety)）；`agenteval init` 和 `custom-check` 示例都是可以直接运行的例子。

`--reuse` 按候选的声明来匹配试验，而不是按它的命令所运行的代码：修复了 `agents/run.sh` 里的 bug，旧结果照样会被复用。把决定这个命令本身的文件列在 `cli.version_files` 下（相对于任务目录，和校验的一样）：它们的内容会被哈希进试验的身份，所以编辑其中任何一个，都会让该候选的每次试验都成为新的试验。

```yaml
    cli:
      argv: [sh, agents/run.sh, chat, --model, deepseek-v4-pro]
      version_files: [agents/run.sh, agents/chat.mjs]
```

agenteval 看不到命令花了多少钱，所以它的成本记为未观测：表格中显示 `unobserved`，每次成功的成本为 `null`，并在 `GAPS.md` 中注明。端到端的某一路如果有这样的步骤，已观测到的部分就已经太贵时可以判它输，但不会因为成本判它赢；其余情况下，`lowest-cost` 链路的结论是 `not-validated`。知道自己花费的命令可以自行报告。在 `cli:` 下声明 `reports_usage: true`，并让命令在工作目录中写入 `.eval-usage.json`：

```json
{ "cost_usd": 0.0727, "prompt_tokens": 60180, "completion_tokens": 4070 }
```

只对你信任会写这个文件的命令声明它。被评测的 agent 同样可以写入自己的工作目录，所以一个你直接运行的 agent 可能会给自己定价。预期的用法是一个包装脚本，从它运行的 harness 中复制这个数字，就像 `tasks/harbor-spike` 对 Harbor 做的那样。这个数字记为 `estimated`，`GAPS.md` 会列出自报成本的候选。

agent 工具自己给出的成本数字按它自家厂商的价格计算（claude 对它不认识的模型一律按 Opus 价格计）。要让 agenteval 来定价，声明 `reports_usage: tokens`，让命令只报告 token 数，并给候选指定它运行的 `model`（一个 OpenRouter id，按 OpenRouter 目录定价），或者为直连服务商给出 `price`（每百万 token 的美元价格）：

```yaml
  - id: deepseek-v4-pro
    adapter: agent-cli
    price: { input: 1.32, output: 3.96, cache_read: 0.044 }   # 或：model: deepseek/deepseek-v4-pro-0813
    cli:
      argv: [node, agents/run.mjs, deepseek-v4-pro, "{{max_cost_usd}}"]
      reports_usage: tokens
      env: { ANTHROPIC_API_KEY: "${DEEPSEEK_API_KEY}" }
```

```json
{ "prompt_tokens": 1200, "completion_tokens": 3400, "cache_read_tokens": 81000, "cache_write_tokens": 9000 }
```

非零退出的命令，无论校验结果如何，都会让它的试验失败。如果命令本身是一个有自己判定的 harness（它自己的门槛、它自己的验证器），在步骤上（或候选的 `cli` 上）声明 `exit_code: ignore`：退出码作为证据保留，由校验来决定。`combine` 和 `judge` 也会把它应用到声明之前记录的运行上。

可能因服务商而失败的命令（订阅的用量上限、服务中断）可以把这一点说出来：在 `cli:` 下声明 `provider_error_exit: 75`，并让命令以这个退出码退出。这次试验就成为服务商错误：不评分，不计入分母，计入触发运行中止的计数，并且无论 `exit_code` 怎么设置，`--reuse` 都会重新生成它。不声明的话，任何退出码都不能让试验免责。

在本机运行的命令会继承你的 HOME，连带你的个人配置：`~/.agents` 或 `~/.codex` 下的 skill、你的 git 身份、shell rc 文件。一个会列出已安装 skill 的 harness 会把你的 skill 提供给候选，别人也就无法复现这次试验。在 `cli:` 下声明 `home: isolated`，每次试验会得到一个独立的空 HOME，并去掉那些指回你 HOME 的变量（`CODEX_HOME`、XDG 目录、pnpm/npm 导出的关于启动 agenteval 的那个脚本的变量）。Playwright 浏览器、pnpm store、npm 缓存和 Docker 客户端配置会保留，所以不需要重新下载；还会写入一个 git 身份（`agenteval`），让 agent 能够提交。命令校验也接受同样的 `home: isolated`，这样运行 harness 自带 linter 的校验，看到的就是候选看到的环境。两者都属于身份的一部分：改动其中一个就会重新生成（或重新评分）。它把你的配置挡在试验之外；但它不是沙箱，因为命令仍然可以读取它指定的任何路径。那条边界要靠 `cli.image`。

命令还可以留下它的 **trace**（轨迹）：agent 在输入和输出之间是怎么工作的。在 `cli:` 下声明 `trace: atif`，并让命令留下 `.eval-trace.json`，即一份 ATIF 文档（Harbor 的 Agent Trajectory Interchange Format，Harbor 会为每次试验写出 `agent/trajectory.json`；`tasks/harbor-spike` 会复制它）。agenteval 会从中读出轮次、工具调用和每轮 token：`scores.jsonl` 每行上的计数（`agent`）、`traces/` 下的轮次列表，以及报告中的 “Agent activity” 表。格式本身没有的字段（ATIF 不记录重试）为 null，绝不是 0；无法读取的 trace 会在该行上注明（`agent_error`）；因超时被停止的命令，其 trace 仍会被读取，并标记为 `killed`。声明 `trace` 不会改变试验的身份，所以 `--reuse` 仍然能复用之前的运行。不声明的话，`GAPS.md` 会说明没有观测到 agent 的活动。原始文件保留在 `checks/` 下该试验的文件夹里，[看板](#dashboard)中该试验的页面会逐步展示它。

直接运行 `claude -p` 的命令声明 `trace: claude-code`，并把 `--output-format stream-json --verbose` 的输出 tee 到 `.eval-trace.jsonl`（`tasks/agb-flow/agents/agb-step.mjs` 就是这么做的）。这个流还包含重试、权限拒绝、上下文压缩以及每次工具调用的判定，其结尾的汇总可以充当用量报告，所以不需要 `reports_usage`；它的成本是 claude 自己的估算，记为 `estimated`。部署标签也来自这个流：订阅登录是 `cli/anthropic-subscription`，API key 是 `cli/anthropic`。

一个流里可以有多条结尾汇总：会话被后台子 agent 再次唤醒时，每次都会打印一条；一个命令也可以运行多个会话。每个会话取最后一条汇总，各会话再相加。如果 agent 在最后一条汇总之后还在工作（被停止，或崩溃了），已知的部分会作为下限保留，成本来源记为 `none`。超过 64 MB 的 trace 不会被读取。

被服务商拒绝或中断的 agent（用量上限、服务中断）并不是没做好任务：这次试验记为 `provider_error`，和模型候选一样。它不评分，不算到候选头上，`--reuse` 会重新运行它；命令随后卡住直到超时的，也一样。Claude 的流自己会说明这一点；但 API 因请求格式错误或过大而拒绝的（400、413、422）仍算 agent 自己的失败，因为请求可能就是它这样构造的。ATIF v1 没有字段说明运行如何结束，所以由包装脚本写在文档根部的 `extra` 里：`ended`（`finished`、`max_turns`、`max_budget`、`error` 或 `provider_error`），若是最后一种，再用 `provider_error` 写上服务商的原话。

`prompt_tokens` 是既没有从缓存读取、也没有写入缓存的输入。步骤的 `max_cost_per_trial_usd` 会以 `{{max_cost_usd}}` 和 `EVAL_MAX_COST_USD` 的形式传给命令，模型价格以 `EVAL_MODEL_PRICE`（JSON，每百万 token）传入，这样包装脚本可以把上限换算成它所用工具的单位；agenteval 无法在 agent 运行中途叫停它，所以由命令自己执行这个上限。`env` 中的 `${NAME}` 在命令启动时从环境变量（或 `.env.local`）读取，所以 spec 和运行记录里都不会保存密钥；如果某个变量没有设置，`check-task` 会将其标为阻断项。

<a id="check-scripts"></a>

### 校验脚本

`kind: command` 校验在试验的工作目录中运行：里面有候选的文件，加上 `output.txt`（交付物）、`input.txt`（测试用例）和 `meta.json`（`{step, candidate, input, trial}`）。对 `prompt` 模型，`output.txt` 是它的文本回答；对代码候选和命令候选，它以 ```` ```file: ```` 块的形式包含各个文件，所以请直接读取文件本身。

如果命令候选声明了 `cli.trace` 并且已经完成，`trace.json` 也会在那里：记录 agent 是怎么工作的，结构与报告读取的一致（`turns`、`tool_calls[{name, ms, failed}]`、`retries`、`ended`，……）。这样校验既能评判结果，也能评判过程：测试确实运行过，没有使用禁用的工具，agent 没有在同一个失败的调用上反复打转。只在 `trace.json` 存在时应用这类规则，不存在时只评判交付物：模型候选永远没有 trace，而 `check-task` 会用空答案、无 trace 来探测校验，所以离不开 trace 的校验会让它自己的任务被阻断。trace 缺失这件事已经记录在该试验的行上。对于 oracle 探测，参考目录可以自带一个 `trace.json`，它会和其他文件一起被复制进去。

常见规则不需要写脚本。两种校验都可以带 `trace:` 规则，在校验本身之后，对每个声明了 `cli.trace` 的候选进行判断：

```yaml
evaluators:
  required_checks:
    task-tests:
      kind: command
      argv: [node, checks/task-tests.mjs]
      trace:
        tool_used:                     # 按工具：至少 min 次、至多 max 次调用
          - { name: Bash, min: 1 }     #   agent 确实运行了点什么
          - { name: WebFetch, max: 0 } #   并且从未访问网络
        tool_order:                    # 前者的首次调用早于后者的首次调用
          - { first: Edit, then: Bash }
        max_tool_calls: 60
        max_turns: 40
        max_repeated_failures: 3       # 没有任何工具连续失败超过 3 次
```

trace 违反的规则会让一个原本通过的校验失败，证据会指明是哪条规则（`trace rule: Bash called 0 times, min 1`）。没有 `cli.trace` 的候选只按交付物评判，证据中也会写明；声明了 trace 却没有留下的候选为 `not_evaluated`，即未判定，而不是失败。`max_repeated_failures` 需要一种记录调用是否失败的格式：Claude Code 的流有记录，ATIF 没有；当某条规则无法对某个候选进行判断，或者该步骤上没有任何候选声明 trace 时，`check-task` 会发出警告。这些规则属于校验版本的一部分，所以在命令校验上编辑它们，会像编辑脚本一样，在 `--reuse` 时重新评分复用的试验，而不必重新运行 agent。

退出码 `0` 表示通过，`1` 表示候选失败；其他任何情况（崩溃、超时）都记为评估器错误，绝不归咎于候选。打印 `{"evidence": "...", "reason": "..."}`，两者都会随试验保存。如果校验衡量的是交付物被接受了多少（通过的留出测试、覆盖的需求），而不只是是否通过，就加上 `"score"`（0 到 1 之间的数）：`{"evidence": "held-out 41/44", "score": 0.93}`。成功与否和门槛仍然由通过/失败决定。分数显示在必过校验那一列下；在 `highest-assurance` 中，它会在评审之前打破通过率相同的候选之间的平局；只有当参与比较的每个候选都有分数时，它才起决定作用。加上 `"measures"` 来报告既不是判定、也不是比例的计数，例如一次评审发出的评论数、报出的缺陷数：`{"evidence": "...", "measures": {"comments": 3, "defect_claims": 1}}`。名称用小写 snake case（最多 40 个字符），值为有限数字；其他内容会被丢弃，绝不报错。measures 只用于描述：没有任何门槛、模式或分数会读取它们。报告按候选展示它们，覆盖所有输入，也按标签和划分（split）展示：先对每个输入已评分的试验取均值，再对输入取均值，并给出基于各输入均值的 95% t 区间。只有部分输入报告的 measure，只在这些输入上取平均。`agenteval diff` 会打印每个候选在两次运行中的均值。如果判定由校验查找的多个部分组成，每个部分各自通过或不通过（例如表单的各个字段、PR 的各个已知缺陷），就加上 `"parts"`：`{"parts": [{"id": "deadline", "pass": false, "label": "the appeal deadline", "tags": ["hard"]}]}`。`id` 在该输入的每次试验中指代同一个部分；`label` 和 `tags` 可选。parts 同样只用于描述。报告会列出每个部分，以及每个候选在已评分试验上的通过次数，并按部分的标签给出通过率，95% 区间按部分计数。输入的标签做不到这一点：一个包含两类部分的输入，会把两类都算到它的每个标签下。

带有较多 measures 的校验，可以在 `report` 块中指定计分卡优先展示哪些：

```yaml
evaluators:
  required_checks:
    triage-check:
      kind: command
      report:
        headline:
          - { label: Fields right, measure: fields_right, of: fields, by_slice: true }
          - { label: Notes per answer, measure: notes }
        slice_groups:
          - { title: Difficulty, tags: [normal, hard] }
        parts:
          title: Every field
          tag_groups:
            - { title: Difficulty, tags: [normal, hard] }
        input_groups:
          - { tag: claim, title: Claims, pass: every field right }
          - { tag: empty, title: Empty forms, pass: nothing invented }
```

每个 headline 会成为计分卡的一列，取代把所有 measures 挤在一行里的展示方式（它们仍然全部保留在 measures 部分中）：

- 带 `of` 时，它是一个比例：该 measure 在已评分试验上的总和，除以另一个 measure 的总和，显示为 `13/39 · 33%`。其 95% 区间是 Wilson 区间，按输入计数。
- 不带 `of` 时，它是对输入取的均值，附带 t 区间。
- `measure` 和 `of` 各自接受一个名称，或一个会被求和的名称列表。
- `tag` 只保留带有该标签的输入。没有任何候选有值的 headline（测试集没有使用的标签）会被省略。
- `by_slice: true` 会为该 headline 添加一张按标签和划分展示的表。`slice_groups` 把这些标签按标题分组排列；不属于任何组的标签归入 “Other slices”。

- `parts` 为 parts 部分设置标题，并把各部分的标签分组排列。
- `input_groups` 按标签拆分每个输入的表格，每张表放在说明该类输入上“通过”含义的标题下。当不同类型的输入上“通过”的含义不同时使用它。

在各列下方，计分卡会针对每个 headline 说明是否有任意两个候选存在差异：在输入上做精确双侧符号检验，显著性水平 0.05，未对比较的对数做校正。“No difference shown” 的意思是测试集没能显示出差异，而不是不存在差异。`version_files` 会把脚本哈希进校验的版本，所以编辑脚本会体现在证据中。改用 `kind: tsc` 加 `scaffold_dir: scaffold` 时，会针对 `scaffold/tsconfig.json` 编译生成的 TypeScript。

<a id="code-review-checks-findingsjson-kind-findings-match"></a>

### 代码评审校验（`findings.json`、`kind: findings-match`）

被测的评审者在其工作目录中留下 `findings.json`：一个数组，或 `{"findings": [...]}`。命令候选自己写这个文件。`codegen` 步骤上的模型候选以 ```` ```file: findings.json ```` 块的形式返回它。`prompt` 步骤只产出文本，所以没有 `findings.json`。每条问题发现的格式：

```json
{"file": "src/a.ts", "start_line": 40, "end_line": 42,
 "category": "calculation", "severity": "high",
 "message": "…", "blocking": true, "producer": "security-reviewer"}
```

`message` 必填。没有 `file` 时，它就是 PR 级别的问题发现。行号以 PR head 版本中的文件为准，`end_line` 默认等于 `start_line`。`severity` 取 critical、high、medium 或 low 之一。`category` 取自下面的分类，或者是自由文本。违反这些规则的问题发现会被丢弃并计数，绝不报错。

条目在 `items.jsonl` 中的 `expected`（写入 `references/<id>.txt`）说明评审应该找到什么：

```json
{"kind": "defect", "source": "escaped",
 "defects": [{"file": "src/a.ts", "start_line": 40, "end_line": 42,
              "category": "calculation", "severity": "high",
              "description": "…", "fix_commit": "abc1234", "fix_diff": "…"}]}
```

或者 `{"kind": "clean", "note": "…"}`。类别：calculation、logic、crash、state、data、security、privacy、accessibility、concurrency、resource、ui、other。给条目打上 `escaped`、`seeded` 或 `clean` 标签，再加上类别和严重程度标签，这样报告的切片能把每一类分开来看。

匹配器是内置的，不需要写脚本：

```yaml
evaluators:
  required_checks:
    caught:
      kind: findings-match
      line_tolerance: 3          # 默认 3
      require_category: false    # 默认 false
      llm_fallback:              # 可选
        model: google/gemini-3.1-pro-preview
        provider_route: openrouter
        judge: ambiguous         # 默认值；`all` 会让位置只作参考（见下文）
```

- 在缺陷条目上，当文件相同（经 NFC 规范化、去掉开头的 `./` 后比较），且行范围在两侧各放宽 `line_tolerance` 后有重叠时，一条问题发现就算捕获了一个缺陷。开启 `require_category` 时，类别也必须相同（忽略大小写）。落在缺陷所在文件但不在其行范围内的问题发现，或者没有行号、没有文件的问题发现，算作有歧义。只有有歧义的问题发现会交给 `llm_fallback`，每个条目调用一次。没有 fallback 时，它们保持未匹配。每个缺陷都被捕获时，该条目通过；部分捕获会在证据中写明。
- `llm_fallback.judge: all` 会把每条问题发现与每个缺陷一起交给 fallback，仍然是每个条目调用一次，并且只有它判定的匹配才算捕获。仅仅落在缺陷行上的评论不再算数（在出错的那一行上挑命名的小毛病不算捕获），而在另一个文件里、指出了这个错误的评论则算。缺陷范围很宽时使用它，挖掘得到的缺陷往往如此：一次修复的行可能跨越一整条规则。`caught_on_location` measure 保留仅凭位置会得出的结果，以便比较两种读法。此时评分依赖 fallback：在信任这个比率之前，先校准它。
- 一个缺陷对应一次修复。`code-review build` 为一次修复涉及的每个文件各写一条记录，所以共享同一个 `fix_commit` 的记录是同一个缺陷的多个位置。任何一个位置被问题发现捕获，该缺陷就算被捕获；fallback 也只看到它一次，连同它的所有位置。没有 `fix_commit` 的记录是各自独立的缺陷。
- 在干净条目上，没有任何问题发现声称存在缺陷时，评审通过。`blocking: true` 的问题发现算作一次声称，`blocking: false` 的不算。没有 `blocking` 时，由 fallback 对该问题发现分类。没有 fallback 时它算作声称，证据中会写明。
- 没有 `findings.json` 会让试验失败（“no review”）。它绝不会被当作一次干净的评审而通过。不是合法 JSON 的 `findings.json` 同样失败。缺失或格式错误的 `expected`，或者尝试 3 次后仍失败的 fallback，属于评估器错误。
- 证据会写出每个缺陷的位置（修复涉及多处时写出各处），说明它是按位置还是由 LLM 捕获的，以及由哪条问题发现捕获。每个决定还会写入试验保留的工作目录中的 `findings-match.json`。该记录保留缺陷的位置，但绝不包含描述或修复，因为之后的试验可以读取 `runs/`。
- 版本涵盖各选项，以及 fallback 的模型、路由和提示词。改动其中任何一项，都会在 `--reuse` 时根据每次试验留下的 `findings.json` 重新评分复用的试验。
- `check-task` 会把一个完美评审者会留下的评审交给校验：每个已知缺陷变成落在其自身行上的一条 blocking 问题发现，干净条目得到 `[]`。校验必须让这份评审通过、让一份空评审失败，两次探测都不调用 fallback。

该校验报告以下 measures：

| measure | 条目 | 统计内容 |
|---|---|---|
| `findings`、`invalid_findings` | 全部，有评审时 | 有效的问题发现，以及被丢弃的问题发现 |
| `no_review` | 全部，没有评审时 | 1：试验没有留下可读的 `findings.json` |
| `defects`、`caught` | 缺陷 | 已知缺陷数（每次修复算一个），以及被捕获的数量（试验没有留下评审时为 0） |
| `matched_deterministic`、`matched_llm` | 缺陷 | 按位置、或通过 LLM 匹配到缺陷的问题发现（每条只计一次） |
| `caught_on_location` | 缺陷，`judge: all` 时 | 有问题发现落在其上的缺陷，无论该问题发现说了什么 |
| `unmatched_findings` | 缺陷 | 没有匹配到任何缺陷的问题发现 |
| `knowable_defects`、`knowable_caught` | 缺陷，标准答案注明时 | 评审者本可以知道的缺陷，以及其中被捕获的数量 |
| `defect_claims` | 干净，有评审时 | 声称存在缺陷的问题发现 |

`findings-match` 自带一个 `report`（声明你自己的即可替换它）。计分卡（`decision: scorecard`）会按候选优先展示这些数字：

- **Knowable defects caught**（捕获的可知缺陷）：`knowable_caught` 占 `knowable_defects` 的比例。如果没有任何缺陷注明是否可知，则省略。
- **Defects caught**（捕获的缺陷）：`caught` 占 `defects` 的比例，覆盖所有试验。
- **Defect claims per clean item**（每个干净条目报出的缺陷数）：`defect_claims` 的均值。
- **Precision on defect items**（缺陷条目上的精确率）：匹配到的问题发现（`matched_*`）占这些再加上 `unmatched_findings` 的比例。它使用只在缺陷条目上报告的 measures，而不是 `findings`，因为干净条目也会报告 `findings`。没有 fallback 时，它是一个下界。
- **Findings per review**（每次评审的问题发现数）：`findings` 的均值。

捕获的缺陷和报出的缺陷也会按来源（escaped、seeded、clean）分别展示。

该校验把每个缺陷作为一个部分（part）报告（`D1`、`D2` …，按标准答案中的顺序），并打上它的类别、严重程度标签，标准答案注明时还会打上 `knowable` 或 `not-knowable`。报告中的 **Every known defect**（所有已知缺陷）会列出全部缺陷，以及每个候选在其试验上的捕获次数，并根据缺陷本身给出按类别、严重程度和可知性划分的捕获率。条目自身的标签会把该条目的每个缺陷都算到每个标签下，所以它们被归入 “Other slices”。

**Defect claims on clean items**（干净条目上报出的缺陷）按报出的缺陷数对干净条目排序，展开某一行时会显示被计入的评论。它读取每次试验留下的 `findings-match.json`，所以需要运行旁边有 `checks/`。“干净”的意思是之后没有任何修复把 bug 追溯到这个 PR，而不是说它没有 bug，所以在把报得最多的那些判为误报之前，先读一读它们。

每个输入的表格分成两张，因为“通过”的含义不同：在缺陷条目上，是捕获了每个已知缺陷；在干净条目上，是没有问题发现声称存在缺陷。

始终没有产出的评审（崩溃、无法读取的 JSON）会让试验失败。在缺陷条目上，每个缺陷都算作漏掉。在干净条目上，它既不报告 `defect_claims` 也不报告 `findings`，所以“每个干净条目报出的缺陷数”和“每次评审的问题发现数”是对实际存在的评审取均值：一个一半时间都在崩溃的评审者，看起来并不会因此只有一半那么多误报。

**被测评审者能读到什么。** 条目的 id 就是交给它的输入，也是它的 fixture 所在的目录，所以 `build` 给干净条目命名的方式和其他条目一样。当候选在宿主机上运行、且没有 `cli.image` 时，有两样东西没有被隔离：

- 校验会在 `runs/` 下每次试验保留的目录中留下 `findings-match.json`。其中没有描述或修复，但确实包含每个缺陷的文件和行号，以及该条目是否干净，之后的试验可能读到它。
- `code-review-build.json`，以及位于任务内部的任何 `--mined` 目录，都写明了哪些条目是干净的、缺陷是什么。

`check-task` 会对没有镜像就运行的候选发出警告。如果评审者不是你可以信任的，给它们配上 `cli.image`，或者把挖掘目录放在任务之外。

fallback 读取的是它正在评分的评审者写下的文本。每条问题发现以单行的一个 JSON 对象交给它，所以评论无法冒充标准答案、判定或另一条问题发现；消息会在 4,000 个字符处截断。这缩小了评审者能对评分者施加的影响；但它并不能让 LLM 免于被说服，这也是要拿人工结果来校准它的又一个理由。

fallback 的调用不计入运行的成本或 `budget_usd`。`agenteval calibrate` 目前还不能用人工标注来检验 fallback。它校准的是绝对评分评审给出的 1–5 分，没有这些分数的运行会被拒绝。它的标注是按回答给的，而 fallback 是按问题发现与缺陷的配对做决定的。要在信任 fallback 之前强制执行 ≥ 90% 一致率的门槛，还缺三样东西：

- 按问题发现与缺陷配对的标注；
- 一个读取 `findings-match.json` 中各项决定的 calibrate 模式；
- 一个使用该结果的门槛。

<a id="saying-what-a-task-evaluates"></a>

### 说明任务评测的是什么

报告开头会说明评测了什么，这样从没看过 spec 的读者也能明白这些数字的含义。由四个可选字段来承载：

```yaml
description: "Which model triages a denied Medicare SNF claim correctly? 30 synthetic claims …"
workflow:
  steps:
    - id: triage
      description: "Decide why a claim was denied and what to do next."
      test_set:
        id: claim-denials
        labels_file: checks/manifest.json   # { "cd-001": { "tags": ["hard", "span-dates"], "split": "holdout" } }
evaluators:
  required_checks:
    triage-check:
      kind: command
      description: "Root cause, next action and deadline match the answer key."
```

在 spec 顶层加上 `caveats` 列表，写出读者必须留意的事项（没人校准过的评审、没人确认过的标注）。报告会把它们列在描述下方，标题为 **Read these numbers with care**（谨慎解读这些数字）。

`description` 作为报告开头的 **What it evaluates**（评测内容）；步骤的 `description` 会显示在该步骤 id 出现的每个地方旁边（工作流的步骤卡片、步骤的报告），所以请按步骤做的事来命名步骤，并在这里说明；校验的 `description` 会在 **How success is decided**（如何判定成功）下替换它的版本哈希；有 `labels_file` 时，报告会增加 **Results by input tag**（按输入标签的结果）：每个候选在每个标签和划分上必过校验的通过情况。所有这些，以及校验的 `report`，都会被固化进运行的 `manifest.json`。对在这些字段出现之前产生的运行执行 `agenteval report`，会从任务当前的 spec 中读取它们，并在页面上注明这一点。
<a id="a-test-set-as-one-file"></a>

### 用一个文件写测试集

如果每个输入是一段文本，答案又能写进一行，就可以把整个测试集写成一个 JSONL
文件，代替 `inputs/`、`references/`、标签文件和 id 列表：

```yaml
test_set:
  id: revenue-questions
  items_file: items.jsonl      # 旁边再写 inputs: [q-001, q-007] 就只运行其中一部分
```

```jsonl
{"id":"q-001","input":"What was enterprise net revenue in Q3 FY2026?","expected":{"q3_net_revenue_usd":4210000},"tags":["ordinary"],"split":"dev"}
{"id":"q-002","input_file":"packets/q-002.txt","expected":{"q3_net_revenue_usd":3980000},"tags":["source-conflict"],"split":"holdout"}
```

每一行需要一个 `id`，并且 `input`（字符串，或任意 JSON 值）和 `input_file`
（相对任务目录的文件，按原样读取；用于太长、不适合写在一行里的输入）二者必须恰好有一个。
`expected`、`tags` 和 `split` 可选；其他键（例如 `provenance`）会被忽略。

加载 spec 时，这些条目会被写成 `inputs/<id>.txt` 和 `references/<id>.txt`：字符串原样写入并加一个换行，
其他值写成两空格缩进的 JSON 并加一个换行。这样校验、评审和报告读的还是它们一直读的那些文件。
items 文件是源头：改了它，由它写出的文件就会被重写。
如果某个写出的文件在 items 文件之后被手工改过，它永远不会被悄悄还原；某行没有 `expected` 时，
对应的参考答案也永远不会被删除：这两种情况下加载都会失败，并指出是哪个文件。候选运行期间，
items 文件和 `references/` 一样不可读，因为它里面有答案。目前 items 文件只用于单步骤任务，
并且它取代 `labels_file`。

`expected` 就是 `check-task` 所说的参考答案：它作为交付文本（`output.txt`）交给校验，
校验必须让它通过。运行期间，校验把它当作答案，从 `$EVAL_REFERENCES_DIR/<id>.txt` 读取。
对 `prompt` 模型来说两者是一致的——它的答案就是文本。命令候选的交付物是它留下的文件，
所以运行期间它的校验读这些文件；`check-task` 用参考答案探测它时，校验读的是 `output.txt`。

<a id="workflows"></a>

### 工作流

一个任务可以有多个步骤，每个步骤在自己的输入上单独评测。加上
`input_from: <前一个步骤的 id>` 就能把它们串联起来：这样运行时还会把整条串联跑两遍——
一遍每个步骤都用 `control_candidate`，一遍每个步骤用各自推荐的候选——并报告组合是否胜过单一模型。
`chain-offline` 示例演示了这一点。

在串联中，一个步骤的输入是上一个步骤的输出，渲染为文本。
如果 agent 的下一阶段需要项目本身，就在被串联的步骤上加 `handoff: workdir`：
它的工作目录会以上一步骤留下的文件开始，而它的输入文本仍是根输入的文本。

一个输入也可以是一个起始状态：在 `test_set` 下设置 `fixture_dir: fixture` 后，
`fixture/<input>/` 会在命令候选启动前被复制到它的工作目录（其内容是试验身份的一部分，
所以改了 fixture 就是新的试验）。这样多个步骤可以共用输入名，各自有一个 fixture；
`references/<step>/<input>` 优先于 `references/<input>`。命令候选通过
`EVAL_STEP`、`EVAL_INPUT` 和 `EVAL_CHAINED`（工作目录是交接过来的时为 `1`）得知自己所处的位置，
所以一条命令可以服务所有步骤；校验可以在 `meta.json` 的 `fixture` 里找到 fixture 的路径。

整条串联的成本可能远高于任何单个步骤。`workflow.e2e` 用来限制它：

```yaml
workflow:
  control_candidate: opus
  e2e:
    inputs: [demo-todo]        # 只在这些根输入上运行串联
    final_checks: [app-gates]  # 用这个校验给串联的最终产物打分
```

`e2e.steps.<step>`（`max_cost_per_trial_usd`、`maximum_completion_time_seconds`）
只在两路对比中提高某个步骤的上限，因为在那里它做的事可能远多于在自己的输入上。
`final_checks` 只在串联中替换最后一个步骤自己的校验：一个步骤在自己的输入上评测（比如一个子任务）
和串联的交付（所有子任务）通常需要不同的校验。`e2e.judge`（`rubric_file`，以及可选的
`show` 和 `dimensions`）逐个用例两两对比两路的交付；和步骤的评审一样，它只提供参考，由门槛做决定。

两路按运行模式所看的指标比较：每次成功工作流的成本、耗时中位数，或者在 `highest-assurance` 中看稳定性。
稳定性打平时，再看串联最后一个校验给出的 `"score"`，和比较一个步骤的候选时一样：两个构建都能启动，
但一个通过 46 项留出测试中的 45 项，另一个只通过 37 项中的 6 项，它们并不相等。
如果声明了 0 到 1 之间的 `minimum_meaningful_difference`，它对两者都适用：稳定性的差距小于它就算打平，
接着看分数；分数的差距小于它就保留对照。
按分数比较，要求两路的每个用例都有分数；两项都打平则保留对照。在其他模式中，分数不参与决定，
但如果采用的组合分数更低，报告会写明。

被服务商（用量上限、服务中断）或运行中止（预算、连续错误、取消）打断的链，不算这一路的失败：
它不计入可靠性，两路只在双方都跑完的用例上比较。如果缺的用例决定了某一路能不能过门槛，
判定就是 `not-validated`；否则判定照常给出，但永远不会是 firm。两种情况下，运行都会写明缺了多少用例、
为什么缺，并以 `3` 退出。`run --reuse` 会保留各步骤的结果，把两路重新跑一遍。

报告里的 **Where the chains stopped** 一节告诉你该看哪个步骤：每一路有多少用例通过了所有步骤，
其余的按停下的步骤和校验给出的原因归组。校验输出的 `"reason"` 要简短，写清错在哪一类，
而不是写这个用例的细节，这样归组才有用。它说的是串联停在哪里，不一定是原因所在：
一个步骤自己的校验漏掉的问题，会在后面的步骤才暴露出来。

不同步骤要评审的东西不同，运行难度也不同。一个步骤可以有自己的 `judge` 块
（`rubric_file`、`methods`、`pairing`、`votes`、`show`、`dimensions`；评审模型仍是
`evaluators.judge.model`）和自己的 `concurrency`。命令行上的 `--concurrency` 会覆盖这两者。

<a id="comparing-fewer-pairs"></a>

### 少比较一些对

`pairwise-swap` 在每个输入上比较每一对候选，每对两次评审调用。这随候选数的平方增长：
12 个候选、7 个输入就是 462 对、924 次调用。`pairing`（写在 `evaluators.judge` 上，
或写在步骤自己的 `judge` 块上，后者优先）可以选更少的对：

| `pairing` | 每个输入的对数，n 个候选 | 12 个候选 × 7 个输入 |
|---|---|---|
| `all-pairs`（默认） | n(n−1)/2 | 462 |
| `reference`，或 `{ scheme: reference, reference: <id> }` | n − 1 | 77 |
| `swiss`，或 `{ scheme: swiss, rounds: R }` | 最多 R · ⌊n/2⌋ | 168（R = 4） |
| `knockout` | n − 1 | 77 |

```yaml
evaluators:
  judge:
    model: google/gemini-2.5-flash
    rubric_file: rubrics/summary.md
    methods: [pairwise-swap]
    pairing: { scheme: swiss, rounds: 4 }
```

- **reference** 把每个候选和同一个参照候选比较。不写 `reference` 时，参照就是
  `workflow.control_candidate`。参照应选一个你预计属于最强之列的候选，而不是一个弱基线：
  每个在所有输入上都胜过弱参照的候选会得到相同的分数，选择就只能靠决胜规则。
  当参照是对照候选（默认）时，它还会赢下完全打平的情况，和对照一贯的规则一样，
  所以一个常判平局的评审会偏向它。一次没有包含参照的运行（`run
  --candidate`）不评审任何对，并把每一对记录为未评审及其原因。
  在参照没有输出、或被提前停止跳过的输入上，那里的每一对都不评审。
- **swiss** 每个输入进行 `rounds` 轮，默认 ⌈log₂ n⌉ 轮，最多 n − 1 轮。
  在模拟中（12 个候选、7 个输入、一个有噪声的评审），默认设置有 75% 的概率找到最佳候选，
  all-pairs 是 77%，成本却只有 36%；要让整个候选的排序接近，大约需要 n/2 轮。
  这只是参考，不是保证：它取决于评审。在 `evaluators.judge` 上设置的轮数，
  遇到较小的步骤会被截到 n − 1；步骤自己设置的轮数超过它则会被拒绝。
  第一轮把种子排序的上半部分和下半部分配对。之后每一轮把战绩相近、还没交过手的候选配对。
  候选数为奇数时，每轮有一个候选轮空；第一轮的轮空在每个输入上沿候选列表上移一位，
  所以没有谁会在每个输入的第一轮都轮空。超过大约 n/2 轮后，一轮可能无法在不重赛的情况下让所有人配对；
  这时它会把重赛减到能找到的最少，并且不评审这些重赛（评审会再读一遍同样的两份输出），
  这两个候选在那一轮轮空。所以即使 n − 1 轮也不一定比较了每一对。
- **knockout** 是单淘汰赛，种子靠前的候选可以轮空。打平的比赛由种子更高的一方晋级，
  评审没能判定的比赛也是如此，所以一个在交换顺序后经常自相矛盾的评审，会让很多比赛变成按种子决定。
  评审果断时，淘汰赛能找到冠军；对决赛以下的排序它说明不了多少。一个唯一一场比赛输给冠军的候选，
  对其他任何人都没有判定，所以拟合会把它放在中间附近。在更省钱的方案里，Swiss 是更稳妥的默认选择。
- 锦标赛（swiss、knockout）的种子顺序按每个输入打乱，同一个输入名每次都相同。
  如果每个输入都按列表顺序排种子，列表位置就会左右结果。
- 在某个输入上没有输出的候选不参加该输入的锦标赛，也不算输。
- `pairing` 只在运行 `pairwise-swap` 的地方生效，以及在 `agenteval judge` 上生效
  （它可以在任何步骤上比较对）。如果继承来的 pairing 某个步骤无法满足（缺少参照），
  而该步骤又不做两两对比评审，就忽略它。只有两个候选的步骤只有一对，所以在那里每种方案都等于 all-pairs。
- 如果预算停止、中止或取消在锦标赛中途结束了评审，剩下的轮次不会再安排；
  `GAPS.md` 会列出每个被截断的输入及其已进行的轮次。
- 一次合并运行（`agenteval combine`）中，只要有任何来源只比较了部分对、并且仍贡献了判定，
  就按 Bradley-Terry 拟合排名。

每场比赛仍按两种顺序评审。在 `all-pairs` 以外的任何方案下，候选面对的对手不同，
原始胜率会偏向抽到弱对手的候选。因此评审的排名改用 **Bradley-Terry 分数**：
即对其余候选的预期胜率份额，由所有判定拟合得出，平局算一半，并加一个弱先验，
让全胜或全败候选的实力保持有限。`judge-preference` 按这个分数排名，
`highest-assurance` 的评审决胜规则使用它，报告的评审列、各维度表格的排序和运行结束时的汇总也显示它。
在 `judge-preference` 下，如果选中的候选和第二名从未交手，推荐会说明它们的先后是由拟合还是由决胜规则决定的。
`GAPS.md` 和 manifest
（`judge.pairing`）会记录所用方案。`plan` 统计该方案要比较的对数；当某个候选在某个输入上没有输出、
或某轮 Swiss 跳过了重赛时，这个数是上限。
`agenteval judge` 使用同样的配对方式。

同一个问题问评审两次，答案不一定相同：在我们已记录的运行中，约 6% 的重复评审改变了总体结论，
都是在“赢”和“平”之间变化，从未出现相反的赢家。在 `pairing` 旁边写 `votes: 3`
（可取 1、3、5、7、9，默认 1），每一对就会评审这么多次。得票超过半数的候选赢得这一对
（或这个维度），否则算平局。两两对比的费用会按同样的倍数增加，`plan` 会计入。
报告和 `GAPS.md` 会写明评审有多少对每次答案都一致、多少对在赢和平之间变化、
多少对先后选过两个候选，每场对比也会列出各次投票；只评审一次时，会写明这一点没有测量。
调高 `votes` 后用 `--reuse` 运行，只会补问还缺的那几票。

一次长时间运行如果中途挂掉，用 `agenteval run <task> --yes
--reuse` 恢复：每个试验一结束就写入日志
（`trials.partial.jsonl`），`--reuse` 既从这里、也从已完成的运行中取用已完成的试验，
所以只有未完成的会重新运行。评审的两两对比结论和 1–5 分也同样保留：
如果评审已经被问过同一个问题（同样的产物、rubric 和维度，发给同一个模型、
端点和设置），就直接复用；其中任何一项变了，或者上次评审出错，就重新问。
复用的行在 `reused_from` 里写明来自哪次运行，`GAPS.md` 会给出数量。
在此之前记录的运行没有可供匹配的键，所以它们的对比会再评审一次。
如果想要的是再判一次，`agenteval judge <task> <run>` 总会重新评审两两对比。

一次运行的账目（ledger）记的是得到这些证据总共花了多少，复用来的结果也算在内，
所以两次运行的“每次成功的成本”含义相同。而**花掉的钱**只算一次：`budget_usd` 从不把复用的部分算给这次运行；
`agenteval ls` 和看板的总花费把它算在当初付钱的那次运行上，如果那次运行没有列出（删掉了，或中途断了），
就算在带着它结果的那次运行上。串联运行的总花费包含端到端的两路，以及对它们交付物的评审。终端和报告会把两者都写出来，例如
`$0.2117 new, $0.1517 reused from earlier runs`（前者是本次新花的，后者是复用自早先运行的）。

<a id="how-much-to-trust-a-result"></a>

### 结果有多可信

每个判定都带有一个置信度：

- **firm**（确定）——需要同时满足：
  - 声明了 `execution.minimum_meaningful_difference`（你认为真实存在的最小差距）。
    它的单位随运行模式而定：在 `highest-assurance` 中是比例（0–1）——稳定性、必过校验通过率和校验分数
    与最佳值相差在它以内的都算相等，于是由下一层（评审，然后是成本）决定；在 `lowest-cost` 中是每次成功的美元数，
    在 `fastest-within-cost-ceiling` 中是毫秒数，即候选要取代该步骤的 `control_candidate` 必须节省的量；
  - 在所选候选 95%（Wilson）区间的下界处，每个资格门槛仍然成立，按输入计数。
    30 次中 30 次与真实比率 0.89 相容，所以 1.0 的门槛永远不会是 firm；
    全部通过的记录需要 73 个输入才能过 0.95，35 个输入才能过 0.9；
  - 在 `highest-assurance` 中，所选候选在按输入的精确符号检验上胜过第二名
    （端到端判定检验的是起决定作用的那一项：成功与否，或最后一个校验的分数）；
  - 通过门槛的候选在相同的输入和试验上运行过。预算停止、中止或取消会一个一个地留下未开始的试验，
    所以最后一个输入可能只跑到一个候选而没跑到其他候选；这时原因里会说明谁跑了什么，
    `--reuse` 会把剩下的跑完；
  - 模式不是 `judge-preference`。
- **directional**（只有方向性）——其他情况：足以查看证据，不足以做决定。
  大多数小规模运行都只有方向性，`judge-preference` 永远是；报告会列出原因，
  其中的 "How sure" 部分显示区间。`run` 会在每个步骤的表格下打印同样的证据，
  `agenteval report <run>` 会为已完成的运行打印它。
- **needs review**（需要评审）——没有候选通过门槛，所以没有推荐。
- **scorecard**（计分卡）——步骤声明了 `decision: scorecard`：按设计不做选择，
  页面只做比较、不做决定。

提高 `trials_per_case` 可以看候选有多稳定；增加输入可以看它有多通用。

<a id="reading-a-run"></a>

## 阅读一次运行

每次运行都会打印它写入的目录 `tasks/<task>/runs/<runId>/`。打开其中的
`report.html`，或在 `agenteval dash` 中找到这次运行。从上往下读：

1. **判定**——推荐的候选、选出它的运行模式，以及它的置信度（firm / directional / needs review；见
   [结果有多可信](#how-much-to-trust-a-result)）。
2. **选择**——按顺序列出每个资格门槛：它淘汰了谁、淘汰依据的数字，以及剩下了谁。
   *Gated* 表示被门槛淘汰。
3. **候选**——每个候选：成功的试验、通过的校验、两两对比战绩、每次成功的成本、中位耗时。
   下方的 **Per input** 把各候选在每个输入上并排列出：必过校验通过次数 k/n 和校验的各项度量，
   候选之间有差异的输入排在前面；展开一行可以看它的试验，包括校验的结论和每个答案的开头。
4. **评审**——评审在每个维度上偏好什么，以及理由。它和推荐并列报告，而不在推荐之内：
   除非模式是 `judge-preference`，评审不做选择；当它与选择不一致时，报告会指出。
5. **证据**——每个试验的答案，与评审看到的完全一致，以及校验的证据和理由。
6. **未观测到**——这次运行无法测量的内容，记为未知而不是猜测（`GAPS.md`）。

你会遇到的术语：

- **success / failure / undetermined**（成功 / 失败 / 未确定，指一个试验）——成功表示每个必过校验都通过；
  没有校验时为未确定。候选非零退出、超时或什么都没返回，就是没能*完成*
  （`malformed`、`timeout`、`refusal`），这也算失败。因服务商出错而没完成的（`provider_error`）是未确定，不算失败。
- **evaluator error**（评测器错误）——校验或评审本身出了故障；永远不算到候选头上。
- **对照候选**——`control_candidate`：基线。在单个步骤中它用于打破平局；在串联工作流中它是单模型那一路。
- **两两对比，两种顺序**——评审先把 A 与 B 比较，再把 B 与 A 比较。如果两次在某个维度上不一致，
  该维度算平局。评审文本中的 "Output A/B" 是这一对中的第一个/第二个候选，与报告中的标注一致。
- **pairing**——两两对比评审要比较哪些对（`judge.pairing`）。默认比较每一对；见
  [少比较一些对](#comparing-fewer-pairs)。
- **成本来源**：`provider-reported` 是 OpenRouter 实际计费的金额。
  `estimated` 是按 token 估价，或由命令通过 `reports_usage` 或它的 trace 自行上报。`none` 表示未观测到：
  命令候选什么都没上报，或它的 trace 只覆盖了部分工作。它的每次成功的成本是未定义，永远不是 $0。

| 文件 | 内容 |
|---|---|
| `report.html` | 上面说的页面；自包含，不需要服务器就能打开 |
| `recommendation.json` | 各门槛、每个门槛淘汰了谁、选择及其理由 |
| `summary.json` | 每个候选的比率，带分子和分母 |
| `scores.jsonl` | 每个试验一行：完成情况、结果、校验证据和理由、成本 |
| `evaluations.jsonl` | 每次校验或评审调用一行——评审在各维度上的推理在这里 |
| `ledger.json` | 按组成部分的成本：生成、评审、打分、重试 |
| `manifest.json` | 实际运行了什么：spec、提示词、评分标准和校验的哈希、模型、评审 |
| `GAPS.md` | 这次运行无法观测的内容 |
| `trace.jsonl` | 每次模型调用一个事件，不含提示词文本 |
| `raw/` | 每个候选的交付物，每个试验一个文件 |

多步骤的运行每个步骤各有一个这样的目录，根目录下还有 `workflow.json`，串联时还有
`e2e-validation.json`。`agenteval report <run>` 会根据这些文件（按运行 id 或路径）
重新生成 `report.html`；数字不会变。

<a id="dashboard"></a>

## 看板

`agenteval dash` 在 http://127.0.0.1:4173 上提供工作区（用 `--port` 修改端口；用
`--workspace DIR` 提供另一个文件夹，例如在克隆的仓库里用
`--workspace datasets` 或 `--workspace examples`）。首页列出各任务、它们最新的判定和总花费；
任务页显示它的运行、从 `spec.yaml` 读回的测试计划，以及它的文件；运行页打开每个步骤的报告。
被合并进另一次运行的运行（`agenteval combine`）会折叠在合并后的运行之下，
合并后的运行按合并时间列出；任务最新的判定从它读取，而不是从其中某一部分读取。

在运行页的 Trials 标签页，或报告的 “Every trial” 表里，点某次试验旁边的 **Open**，就能看到这一次试验：
它是怎么被打分的、为什么，它拿到了什么、答了什么；如果命令留下了 trace，还能看到 agent 的每一步以及每一步得到的结果。
页面上的按钮可以逐个翻看没有成功的试验。读上几次，才能分清是答案错了、校验错了，还是任务本身不公平。
这个页面读取的是运行保存在你磁盘上的文件（`raw/`、`checks/`），所以对以前的运行也有效；导出的看板里没有它。

在任务页上你还可以发起一次运行：它会先显示计划和预算，等你确认这些数字后才运行。按 Ctrl+C 停止看板。

要给不运行 agenteval 的人看，可以导出：

```bash
agenteval dash --workspace datasets --export ~/Desktop/agenteval-dashboard
```

双击 `index.html` 就能打开这个文件夹，不需要服务器，也不需要安装，外观和导航都和实时看板一样：
每个任务、运行、报告和证据表都是导出时的样子。它是只读的：不能运行，不能评审，没有单次试验页面，
并有一条横幅说明导出时间。把文件夹压缩后发送即可；四个数据集大约 12 MB。

<a id="controlling-cost"></a>

## 控制成本

- 先运行 `plan`。不带 `--yes` 的 `run` 也是同样的预览，所以打错字不会让你被计费。
- `budget_usd` 会被强制执行：花费一旦达到它，运行就不再开始新的工作，记录跳过了什么，并以 `3` 退出。
- `execution.early_stop: true`（或 `run --early-stop`）会在某个门槛已无法达到时停止运行该候选，
  即便剩下的每个试验都通过也达不到：门槛 0.9、共 300 个试验时，在第 31 次失败时停止；门槛 1.0 时，
  在第一次失败时停止。反正它也会被门槛淘汰，所以选择不变。在 kyc 和 claim 数据集上，
  这本可以省下约 40% 的生成花费。被停止的候选的比率只覆盖它实际运行的部分，`GAPS.md`
  列出谁在哪里停止。此时 `plan` 显示的生成次数是上限。
- 网络中断会让运行暂停，而不是失败。单次调用遇到传输失败（网络错误、408/409/425/429、5xx）
  会重试两次，间隔一两秒。当跨调用连续出现三次失败时，所有调用都在一个共享闸口等待
  （探测间隔依次为 5 s、10、20、40、60 s），直到有一次成功；在那里等待不消耗调用自己的重试次数，
  试验耗时也不计入。一次中断中等待超过 `execution.outage_wait_seconds`
  （默认 600；0 表示关闭暂停）后，闸口放弃，调用按服务商错误失败；下一次成功的调用会重新启用它。
  `GAPS.md` 记录每一次暂停。
- 连续的服务商错误会中止运行。连续
  `execution.max_consecutive_provider_errors` 个试验在传输层或网关处结束后
  （默认 10；`null` 表示关闭），不再开始新的工作：进行中的调用会完成，每个未开始的单元都会被计数，
  `GAPS.md` 会说明，退出码为 `3`。服务商错误不计入任何候选的分母，所以比率不会错，只是不完整；
  修好网络后用 `run --reuse` 完成。校验失败、拒答和空回复都是候选自己的结果，永远不计入。
- 连续超时也会中止运行，因为一次吞掉请求的中断表现为步骤时限到期后的 `timeout`，而不是服务商错误。
  超时也可能是慢模型自身的结果，所以只有当未应答调用（超时和服务商错误，中间没有任何调用得到应答）
  连续达到 `execution.max_consecutive_timeouts`（默认 10；`null` 表示关闭），
  并且其中至少有两个候选超时时才算数：一个慢模型无法触发它，即便旁边有一个零星的服务商错误也不行；
  只有一个候选的步骤永远不会触发。这一串中的超时保留在本次运行的比率中，`GAPS.md` 会说明；
  `run --reuse` 会重新生成它们，而不是保留。复用的试验永远不计入这两种中止。
- 无法打分的必过校验也会中止运行：一旦连续
  `execution.max_consecutive_evaluator_errors` 个试验以 `evaluator_error` 结束
  （默认 10；`null` 表示关闭），就不再开始新的工作，因为之后的每次生成都要付费却得不到打分。
  只有通过或失败才会重置计数。常见原因是校验程序在运行中途消失（在运行的工作树里执行了 `git checkout`），
  所以要在分支不会变动的 worktree 里运行计费任务。`run --reuse`
  会重新给 `evaluator_error` 试验打分，即使校验没变也是如此，而且不需要为生成再次付费。
  如果复用该试验的那次运行没有保留它的文件，就到那次运行所复用的运行里找，依此类推，直到生成它的那次运行。
- `methods: []` 加上只有命令的候选，任务就是免费的。
- 候选很多时，`judge.pairing` 把两两对比的费用从每个输入 n(n−1)/2 对降到 n − 1
  （reference、knockout）或 R·⌊n/2⌋（R 轮 Swiss）：
  见 [少比较一些对](#comparing-fewer-pairs)。
- `agenteval models <task> --catalog-only` 可以免费发现拼错的模型 id。
- 在 macOS 上，用 `caffeinate -i` 运行计费任务。如果机器休眠，运行会检测到中断，
  在 `GAPS.md` 中说明，并以 `3` 退出。

<a id="safety"></a>

## 安全

- 命令（`agent-cli`）候选**以你的身份在你的机器上**运行——使用你的文件、网络和凭据。
  要改为在 Docker 容器中运行，在它的 `cli:` 块中加上 `image:`。只有工作目录可写；任务自带的脚本
  （`agents/...`）以只读方式挂载，`checks/` 不挂载。除非你设置 `network:`，否则网络是关闭的，
  并且只传入你在 `env:` 中列出的变量。每个试验都会记录它是否被隔离。
  `docker-sandbox` 示例把两种方式并排展示。
- 每个试验及其校验都在工作区之外的临时目录中运行，所以一个没有自己配置的项目永远不会读到工作区的配置
  （`vite.config.ts`、`tsconfig.json`）。它留下的内容会作为证据复制到运行目录下，不含
  `node_modules` 或 `.git`。
- 运行进行期间，任务的 `references/` 不可读，所以命令候选读不到答案；需要对照答案打分的校验
  可以在 `$EVAL_REFERENCES_DIR` 找到一份私有副本。这能拦住到处翻找的 agent，拦不住铁了心要突破的：
  `image:` 才是真正的边界。
- 命令作为独立的进程组运行。超时会停止整棵进程树（agent 及其启动的所有进程），在 agenteval 上按 Ctrl+C 也一样。
  输出很多的命令不会被停止：保留其输出的最后 2 MB。超过 2 MB 或二进制的文件不会被读回作为它的答案；
  trace 会列出这些文件。
- 校验脚本和 `tsc` 总是在你的机器上运行。只声明你自己愿意运行的校验。
- agent 自己的花费对 agenteval 不可见，除非它的命令上报（`reports_usage`）；未上报时显示为未观测到。
  上报的花费计入 `budget_usd`，端到端的两路也包括在内：超过预算后不再开始新的试验。
  已经在运行的试验会跑完，所以也要给每个试验设上限（`max_cost_per_trial_usd`）。
- 看板只监听 127.0.0.1，没有身份验证。

<a id="troubleshooting"></a>

## 故障排查

| 现象 | 怎么做 |
|---|---|
| `OPENROUTER_API_KEY is not set` | export 它，或写进 `./.env.local`；`plan` 和 `models --catalog-only` 不需要 key |
| `no spec found for "..."` | 你不在包含它的工作区里——`cd` 过去、传 `--workspace`，或给出任务的路径 |
| `x-harness.producer is required` | 加上 `x-harness: { producer: prompt, prompt_file: ... }`（或 `codegen`）；见 [Producers](#writing-a-task) |
| `evaluators.judge is not declared, and ...` | spec 中有内容需要评审：声明 `evaluators.judge`，或去掉提到的评审项 |
| `judge ... shares a vendor with candidate(s)` | 选一个所有候选都没用到的厂商的评审模型 |
| 所有候选都被门槛淘汰：`required-check pass rate undefined (0/0)` | 该步骤没有必过校验；加一个，或使用[只用评审打分](#judge-only-grading) |
| 每个试验都是 `skip ... budget limit reached` | `budget_usd` 太低——它必须大于 0，即使是免费任务 |
| 某个候选显示 `evaluator_error` | 你的校验崩溃了，或以 0/1 以外的值退出——是校验的问题，不是候选的问题 |
| 某个候选 `malformed` 并带有 `exited with code N` | 命令候选非零退出，所以试验失败；它的校验仍在它留下的内容上运行了，证据在报告里 |
| 退出码 `3` | 运行完成但不完整：读它的 `GAPS.md` |
| 某个模型在运行中途失败 | 修改候选 id 后运行 `agenteval models <task>` |

<a id="development"></a>

## 开发

如何开发 agenteval 本身——架构、测试、证据格式——见 [CONTRIBUTING.md](CONTRIBUTING.md)。

<a id="license"></a>

## 许可证

[MIT](LICENSE) © 57blocks
