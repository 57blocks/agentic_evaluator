/**
 * The review page's words, in English and Chinese.
 *
 * Reviewers are domain people, not users of this tool, so nothing here
 * assumes they know what a run, a candidate or a rubric is. Only the page's
 * own words are here, and they follow the language of the task's instructions
 * (lang.ts); the rules and the answers are shown as they were written.
 */

import type { ScreenVerdict } from "@/lib/api";

export type Lang = "en" | "zh";

export interface ReviewCopy {
  title: string;
  progress: (done: number, total: number) => string;
  defaultInstructions: string;
  howTitle: string;
  how: string[];
  fullRules: string;
  material: string;
  showAll: string;
  showLess: string;
  moreBelow: string;
  left: string;
  right: string;
  overall: string;
  points: string;
  choices: Record<ScreenVerdict, string>;
  notePlaceholder: string;
  save: string;
  saving: string;
  pickFirst: string;
  readOnly: string;
  pair: (n: number, total: number) => string;
  reviewed: string;
  previous: string;
  next: string;
  showFailed: string;
  hidden: (n: number) => string;
  nothing: string;
  nothingHidden: string;
  allDone: (total: number) => string;
  allDoneMore: string;
  reveal: string;
  revealWarning: string;
  revealConfirm: string;
  cancel: string;
  who: string;
  whoMore: string;
  start: string;
  noFiles: string;
  truncated: string;
  asPlan: string;
  asJson: string;
  plan: PlanCopy;
}

/** Words of the task-plan view: a plan split into areas, each with tasks. */
export interface PlanCopy {
  areas: string;
  tasks: string;
  lines: string;
  acrossAreas: string;
  assumptions: string;
  untitled: string;
  files: string;
  acceptance: string;
  after: (ids: string) => string;
}

const en: ReviewCopy = {
  title: "Blind review",
  progress: (done, total) => `${done} of ${total} pairs done`,
  defaultInstructions: "Each screen shows two answers to the same request. Decide which one is better.",
  howTitle: "How to review",
  how: [
    "Read “What was asked”. Both answers were written from it.",
    "Compare Left and Right. Who wrote which is hidden on purpose, and the sides are shuffled from pair to pair.",
    "Choose an overall answer. Tie means you see no real difference; Both bad means neither could be used as it is. The small letters on the buttons are keyboard shortcuts.",
    "The separate points and the note are optional. A few words on what decided it help most.",
    "Press “Save and next” to keep a pair: a choice you have not saved is lost. You can stop after any pair, come back to where you left off, and change an earlier answer.",
    "If you also have the results report for this comparison, please do not open it until you finish: it says who wrote what.",
  ],
  fullRules: "Full review rules",
  material: "What was asked",
  showAll: "Show all of it",
  showLess: "Show less",
  moreBelow: "There is more below. The question itself may be at the end.",
  left: "Left",
  right: "Right",
  overall: "Which one is better overall?",
  points: "Point by point (optional)",
  choices: { left: "Left better", right: "Right better", tie: "Tie", both_bad: "Both bad" },
  notePlaceholder: "What decided it? (optional)",
  save: "Save and next",
  saving: "Saving…",
  pickFirst: "Choose an overall answer to save.",
  readOnly: "Names revealed: answers can no longer be changed",
  pair: (n, total) => `Pair ${n} of ${total}`,
  reviewed: "done",
  previous: "Previous",
  next: "Next",
  showFailed: "Also show pairs where an answer failed the automatic check",
  hidden: (n) => ` (${n} hidden)`,
  nothing: "Nothing to review: no request has two answers that both passed the automatic check.",
  nothingHidden: " Tick the box above to see the pairs where an answer failed.",
  allDone: (total) => `All ${total} pairs are done. Thank you, you can close this page.`,
  allDoneMore: "You can still change an answer until you reveal who wrote what.",
  reveal: "Show who wrote what…",
  revealWarning: "This shows which system wrote each answer. After that your answers can no longer be changed.",
  revealConfirm: "Show names",
  cancel: "Cancel",
  who: "Who is reviewing?",
  whoMore: "Your answers are saved under this name. Use the same name to continue later.",
  start: "Start reviewing",
  noFiles: "This answer left nothing to show here.",
  truncated: "Cut short here: the file is longer than shown.",
  asPlan: "Show as plan",
  asJson: "Show raw JSON",
  plan: {
    areas: "areas",
    tasks: "tasks",
    lines: "lines of code",
    acrossAreas: "dependencies between areas",
    assumptions: "Assumptions",
    untitled: "(untitled)",
    files: "files",
    acceptance: "Done when",
    after: (ids) => `after ${ids}`,
  },
};

const zh: ReviewCopy = {
  title: "盲评",
  progress: (done, total) => `已评 ${done} / ${total} 对`,
  defaultInstructions: "每一屏是针对同一个要求写出的两份答案，请判断哪一份更好。",
  howTitle: "怎么评",
  how: [
    "先看“原始要求”，两份答案都是根据它写的。",
    "对比左边和右边。页面特意不告诉你是谁写的，每一对的左右顺序也会打乱。",
    "选出总体上哪份更好。看不出实质差别选“差不多”，两份都没法直接用选“都不合格”。按钮上的小字母是键盘快捷键。",
    "分项和备注可以不填。如果愿意，写几个字说明是什么决定了你的选择，最有帮助。",
    "每评完一对都要点“保存，看下一对”，没保存的选择会丢失。评完任何一对都可以停下，下次从停下的地方继续，也可以回头修改。",
    "如果你也拿到了这次对比的结果报告，评完之前请不要打开，里面写着每份答案是谁写的。",
  ],
  fullRules: "完整评审规则",
  material: "原始要求",
  showAll: "显示全部",
  showLess: "收起",
  moreBelow: "下面还有内容，要回答的问题可能在最后。",
  left: "左边",
  right: "右边",
  overall: "总体上哪份更好？",
  points: "分项判断（可不填）",
  choices: { left: "左边更好", right: "右边更好", tie: "差不多", both_bad: "都不合格" },
  notePlaceholder: "是什么决定了你的选择？（可不填）",
  save: "保存，看下一对",
  saving: "保存中…",
  pickFirst: "先选出总体上哪份更好，才能保存。",
  readOnly: "已揭晓，不能再修改",
  pair: (n, total) => `第 ${n} 对，共 ${total} 对`,
  reviewed: "已评",
  previous: "上一对",
  next: "下一对",
  showFailed: "也显示有答案没通过自动检查的对",
  hidden: (n) => `（已隐藏 ${n} 对）`,
  nothing: "没有可评的内容：没有哪个要求有两份都通过自动检查的答案。",
  nothingHidden: "勾选上面的选项，可以查看有答案没通过检查的对。",
  allDone: (total) => `${total} 对全部评完了，谢谢！可以关闭页面了。`,
  allDoneMore: "揭晓之前，仍然可以回头修改。",
  reveal: "揭晓每份是谁写的…",
  revealWarning: "会显示每份答案出自哪个系统。揭晓后就不能再修改了。",
  revealConfirm: "揭晓",
  cancel: "取消",
  who: "谁来评审？",
  whoMore: "你的判断会保存在这个名字下。下次继续时请用同一个名字。",
  start: "开始评审",
  noFiles: "这份答案没有可显示的内容。",
  truncated: "内容太长，这里只显示了前面一部分。",
  asPlan: "按计划显示",
  asJson: "显示原始 JSON",
  plan: {
    areas: "个模块",
    tasks: "个任务",
    lines: "行代码",
    acrossAreas: "处跨模块依赖",
    assumptions: "假设",
    untitled: "（无标题）",
    files: "个文件",
    acceptance: "完成标准",
    after: (ids) => `在 ${ids} 之后`,
  },
};

export const COPY: Record<Lang, ReviewCopy> = { en, zh };
