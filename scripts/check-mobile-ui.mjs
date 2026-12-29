import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
export { rootStyleFiles } from "./check-ui-styles.mjs";
import { uiStyleFiles } from "./check-ui-styles.mjs";

const root = resolve(import.meta.dirname, "..");
const webRequire = createRequire(resolve(root, "apps/web/package.json"));
const { JSDOM } = webRequire("jsdom");
const postcss = webRequire(
  webRequire.resolve("postcss", { paths: [dirname(webRequire.resolve("next/package.json"))] }),
);
export const mobileWidths = [320, 360, 390, 414, 480, 600, 760];

const dividedMetrics = new Set([
  ".monthly-finance__metric",
  ".analytics-overview__metric",
  ".expenses-summary article",
  ".gift-card-ledger__summary article",
]);
const tintedPanels = new Set([
  ".members-directory",
  ".login-card",
  ".board-empty-state",
  ".add-employee-panel",
  ".gift-card-sales",
  ".lost-customers",
]);

const highlightBackground = "rgb(229, 241, 243)";
const workCardShadow = "0 2px 4px #1328321a, 0 7px 13px -5px #13283236";

const panel = (selector) => [
  selector,
  {
    "border-radius": dividedMetrics.has(selector) ? "0px" : "8px",
    "background-color": tintedPanels.has(selector) ? "rgb(247, 249, 250)" : "rgb(255, 255, 255)",
  },
];
const overviewCards = [
  ".overview-metric:not(.overview-metric--flip)",
  {
    "border-width": "0px",
    "border-radius": "6px",
    "background-color": "rgb(247, 249, 250)",
    "box-shadow": workCardShadow,
  },
];
const field = (selector) => [
  selector,
  { height: "44px", "border-radius": "6px", "font-size": "16px" },
];
const touch = (selector) => [selector, { "min-height": { min: 44 } }];
const single = (selector) => [selector, { "grid-template-columns": ["1fr", "minmax(0, 1fr)"] }];
const table =
  '<div class="table-scroll"><table class="data-table"><tbody><tr><td>Long employee name · $1,234.56</td></tr></tbody></table></div>';
const responsiveRecords = `<div class="responsive-data-view"><div class="desktop-data-view">${table}</div><div class="mobile-data-view"><ul class="mobile-data-list"><li><article class="mobile-data-card"><header><div><h3>Long employee name / 员工</h3></div></header><dl class="record-facts"><div><dt>删除原因 / Reason</dt><dd>需要核对的完整删除原因 / A complete reason that must wrap</dd></div></dl><footer class="mobile-data-card__actions"><button class="table-action">恢复</button></footer></article></li></ul></div></div>`;
const dialog = (
  className,
  content = "<label>Reason / 原因<input></label>",
  headingClass = "modal-heading",
) =>
  `<section class="${className}" role="dialog"><div class="${headingClass}"><h2>Long employee name / 很长的员工姓名</h2><button class="close-button">Close</button></div>${content}</section>`;
const tabs =
  '<nav class="section-tabs"><button class="active">月度汇总 / Monthly summary</button><button>工资结算 / Payroll settlement</button></nav>';
const form =
  '<div class="manage-form-grid"><label>姓名 / Name<input value="Long employee name"></label><label>语言 / Language<select><option>使用店铺默认 / Store default</option></select></label></div>';
const catalogDurationPricing = (compact = false) => `
  <fieldset class="catalog-field catalog-field--price-options catalog-price-options-edit${compact ? " catalog-price-options-edit--compact" : ""}">
    <legend>价格档</legend>
    ${compact ? '<div class="catalog-price-options-toolbar"><strong>价格档</strong><button class="secondary-action compact" type="button">添加价格档</button></div><div class="catalog-price-option-headings">价格档</div>' : ""}
    <div class="catalog-price-option-row">
      <label class="catalog-field"><span>Min</span><input value="60"></label>
      <label class="catalog-field"><span>Price ($)</span><input value="85"></label>
      <label class="catalog-field catalog-price-option-discount"><span>Discount</span><input value="15%"></label>
      <label class="catalog-field catalog-price-option-label"><span>Name (optional)</span><input value="30 minutes foot and 30 minutes body"></label>
      <div class="catalog-price-option-preview"><span>Net</span><output>$72.25</output></div>
      <button class="danger-link" type="button">Remove</button>
    </div>
    ${compact ? "" : '<button class="secondary-action compact" type="button">Add duration</button>'}
  </fieldset>`;
const analyticsFilter =
  '<form class="filter-panel"><div class="quick-ranges"><button type="button">最近7天</button></div><div class="analytics-date-fields"><label>开始日期<input type="date"></label><label>结束日期<input type="date"></label></div><label>高光记工<select><option>仅高光</option><option>排除高光</option><option selected>全部</option></select></label><div class="analytics-filter-actions"><button class="primary-action">应用日期段</button><button class="secondary-action">刷新</button></div></form>';
const analyticsDailyReport =
  '<section class="finance-report-section"><div class="finance-report-heading"><h2>每日小计</h2><button class="secondary-action">显示全部列</button></div>' +
  table +
  "</section>";
const analyticsCalendar =
  '<section class="analytics-card analytics-revenue-calendar"><div class="business-date-picker business-date-picker--inline"><section class="business-date-picker__popover"><header><button>‹</button><button class="business-date-picker__month-trigger" aria-expanded="false">2026 年 10 月</button><button>›</button></header><div class="business-date-picker__days"><button class="has-closed-revenue"><time>7</time><small class="business-date-picker__revenue">123456.78</small></button></div></section></div></section>';
const analyticsCurves =
  '<section class="analytics-card analytics-average-revenue"><fieldset class="analytics-curve-options"><legend>选择曲线 · 可同时显示</legend><label><input type="checkbox" checked><svg width="24" height="12"></svg>最近30天平均</label><label><input type="checkbox">全日期累计平均 / Cumulative average</label></fieldset><div class="analytics-plot"><svg width="100%" height="270"></svg></div></section>';
const analyticsOverview =
  '<section class="analytics-overview"><p class="analytics-overview__as-of">Trends as of / 趋势截至 2026-10-07 · 最近已日结日</p><dl class="analytics-overview__metrics">' +
  ["UP", "DOWN", "FLAT", "UP"]
    .map(
      (direction) =>
        '<div class="analytics-overview__metric"><dt>30-day average daily service count / 近30天平均日单量</dt><dd class="analytics-overview__value"><strong>-$123,456,789.12</strong></dd><dd class="analytics-overview__change" data-direction="' +
        direction +
        '">Period change / 环比 <span class="analytics-overview__change-number">↑ 123,456.7%</span></dd><dd class="analytics-overview__caption">Previous period was negative / 上期为负数 · 变化 -$123.45</dd><dd class="analytics-overview__periods"><span>Current: 2026-09-08 — 2026-10-07</span><span>Previous: 2026-08-09 — 2026-09-07</span></dd></div>',
    )
    .join("") +
  '</dl><p class="analytics-overview__note">仅统计已日结样本，起始日期不截断窗口；总收入已扣刷卡手续费。</p></section>';
const analyticsWeekday =
  '<section class="analytics-card analytics-weekday-revenue"><div class="analytics-plot analytics-horizontal-bars"><svg width="100%" height="116"><text class="analytics-bar-value">$1,234.56</text></svg></div></section>';
const analyticsIncome =
  '<section class="analytics-card analytics-income-bars"><div class="analytics-income-controls"><label>统计周期 / Group by<select><option>每天</option><option selected>每周</option><option>每月</option></select></label><ul class="analytics-income-legend"><li><svg width="14" height="14"></svg>总流水 / Total turnover</li><li>店铺收入 / Store income</li><li>总收入 / Total income</li></ul></div><div class="analytics-plot analytics-horizontal-bars"><svg width="100%" height="116"><text class="analytics-bar-value">$12,345.67</text></svg></div></section>';
const monthlyFinance =
  '<section class="monthly-finance"><header class="monthly-finance__toolbar"><div class="monthly-finance__actions"><div class="monthly-finance__month-picker"><button class="secondary-action">‹</button><label><input type="month"></label><button class="secondary-action">›</button></div><a class="primary-action export-link">Export month</a></div></header><div class="monthly-finance__metrics">' +
  Array.from(
    { length: 4 },
    () =>
      '<article class="monthly-finance__metric"><button><span>Monthly total income / 月度总收入</span><strong>$123,456,789.12</strong></button></article>',
  ).join("") +
  '</div><div class="monthly-finance__hero"><section class="analytics-card monthly-finance__trend"><div class="analytics-plot"><svg width="100%"></svg></div></section><section class="monthly-finance__panel"></section></div><section class="monthly-finance__panel monthly-finance__comparison"><table class="monthly-finance__table"><thead><tr><th>Metric</th><th>2026-10</th><th>2026-09</th><th>2026-08</th><th>vs. previous month</th></tr></thead><tbody><tr><th>Average income per order</th><td data-label="2026-10 (01–22)">-$1,234.56</td><td data-label="2026-09 (01–22)">$90.62</td><td data-label="2026-08 (01–22)">—</td><td data-label="vs. previous month">-1,462.3%</td></tr></tbody></table></section><article class="employee-subtotal-card"><header><button>12 单</button></header></article><section class="employee-subtotal-send-panel"><input type="tel"><button class="primary-action">发送</button></section></section>';
const overviewAmount = '<div class="overview-metric"><strong>-$123,456.78</strong></div>';
const overviewFlip = (front, back) => {
  const face = (label, hidden) =>
    `<div class="overview-metric__face${hidden ? " overview-metric__face--back" : ""}"${hidden ? " inert" : ""}><span class="overview-metric__label">${label}</span><strong>-$123,456.78</strong><div class="overview-metric__footer"><button class="ranking-help-button">?</button></div></div>`;
  return `<div class="overview-metric overview-metric--flip"><button class="overview-metric__card-action" aria-label="Flip card"></button><div class="overview-metric__turn">${face(front, false)}${face(back, true)}</div></div>`;
};
const projectStates = [
  [true, true],
  [true, false],
  [false, true],
  [false, false],
]
  .map(
    ([giftEmpty, lostEmpty]) =>
      `<div class="board-store-projects"><section class="board-panel gift-card-sales${giftEmpty ? " gift-card-sales--empty" : ""}"></section><section class="board-panel lost-customers" data-empty="${lostEmpty}"></section></div>`,
  )
  .join("");
const durationPickers = [1, 2, 3, 4]
  .map(
    (count) =>
      `<fieldset class="duration-picker${count === 3 ? " duration-picker--three-options" : ""}" data-option-count="${count}" aria-label="选择时长与价格 / Select duration and price">${Array.from({ length: count }, (_, index) => `<button type="button"><strong>${(index + 1) * 30} 分钟</strong><span class="duration-picker__price">$${(index + 1) * 45}.00</span></button>`).join("")}</fieldset>`,
  )
  .join("");

// Small DOM fixtures use the real component classes, not a browser or a layout renderer.
// They verify resolved styles and reflow rules; they cannot prove pixel layout or overflow.
const customerSwitch = (value, options) =>
  `<div class="capsule-switch customer-switch" data-value="${value}" role="group"><span class="capsule-switch__indicator"></span>${options.map(([option, label]) => `<button class="capsule-switch__option" data-value="${option}" aria-pressed="${value === option}">${label}</button>`).join("")}</div>`;
const customerSwitches = (type, gender) =>
  `<div class="customer-switches">${customerSwitch(type, [
    ["NEW", "New / 新客"],
    ["RETURNING", "Returning / 老客"],
  ])}${customerSwitch(gender, [
    ["MALE", "Male / 男客"],
    ["FEMALE", "Female / 女客"],
  ])}</div>`;
const customerPaletteChecks = [
  ["NEW", "#417658", "#e7f3eb", "#275a3d"],
  ["RETURNING", "#887017", "#fbf2d6", "#6f5415"],
  ["MALE", "#2563a6", "#e8f2fd", "#184b7a"],
  ["FEMALE", "#a45676", "#f8e9f0", "#783a55"],
].map(([value, accent, tint, ink]) => [
  `:is(.customer-switch, .customer-switch .capsule-switch__option, .record-customer-badge)[data-value=${value}]`,
  { "--customer-accent": accent, "--customer-tint": tint, "--customer-ink": ink },
]);
const customerChart =
  '<div class="customer-mix-chart"><svg viewBox="0 0 80 80"></svg><dl><div><dt>Unmarked</dt><dd><span>9999</span><span>100.0%</span></dd></div></dl></div>';
const customerMix = `<div class="overview-metric overview-metric--flip customer-mix-metric"><button class="overview-metric__card-action" aria-label="Flip card to show Customer gender mix"></button><div class="overview-metric__turn"><div class="overview-metric__face"><span class="overview-metric__label">Customer mix</span>${customerChart}</div><div class="overview-metric__face overview-metric__face--back" inert><span class="overview-metric__label">Customer gender mix</span>${customerChart}</div></div></div>`;
const summary = `<div class="summary-strip board-key-metrics">${overviewAmount}${overviewFlip("Total income", "Store income")}</div><div class="summary-strip board-extra-metrics">${customerMix}${overviewAmount}${overviewFlip("Total discounts", "Gift card sales")}${overviewAmount}</div>`;

const dailySnapshotPreview = [
  "Daily snapshot preview",
  "/preview/daily-snapshot",
  '<main class="daily-snapshot-page"><header class="daily-snapshot-page-heading"><h1>Long employee name / 员工每日记工</h1><div class="daily-snapshot-date-controls"><button>Previous</button><time class="daily-snapshot-selected-date">2026-11-15</time><button>Next</button></div></header><section class="daily-snapshot-strip"><div class="daily-snapshot-summary"><div class="daily-snapshot-income"><strong>$123,456.78</strong></div><dl class="daily-snapshot-breakdown"><div><dt>Service wages</dt><dd>$0.00</dd></div></dl></div><section class="daily-snapshot-records"><ol class="daily-snapshot-track"><li><article class="daily-snapshot-record"><h3>Very long service and add-on name</h3><dl class="daily-snapshot-record-facts"><div><dt>Paid</dt><dd><span class="daily-snapshot-payment daily-snapshot-payment--cash"><span class="daily-snapshot-sr-only">Cash $10.00</span><span aria-hidden="true">$10.00</span></span><span class="daily-snapshot-payment daily-snapshot-payment--card"><span class="daily-snapshot-sr-only">Card $123.45</span><span aria-hidden="true">$123.45</span></span><span class="daily-snapshot-payment daily-snapshot-payment--gift">Gift card $0.00</span></dd></div></dl></article></li></ol></section></section><div class="daily-snapshot-overview"><section class="daily-snapshot-calendar"><div class="business-date-picker business-date-picker--inline"><section class="business-date-picker__popover"><header><button>Previous month</button><strong>November 2026</strong><button>Next month</button></header><div class="business-date-picker__days"><button>15</button></div></section></div></section><section class="daily-snapshot-sources"><h2>Earnings by payment source</h2><div class="daily-snapshot-source-scroll"><table><tbody><tr><th>Card + gift card</th><td>$123.45</td><td>$0.00</td><td>$123.45</td><td>$456.78</td></tr></tbody><tfoot><tr><th>Total</th><td>$123.45</td><td>$0.00</td><td>$123.45</td><td>$456.78</td></tr></tfoot></table></div></section></div></main>',
  [
    single(".daily-snapshot-strip"),
    single(".daily-snapshot-overview"),
    [".daily-snapshot-source-scroll", { "overflow-x": "auto", "max-width": "100%" }],
    [".daily-snapshot-sources th:first-child", { position: "sticky", left: "0px" }],
    touch("button"),
    [".business-date-picker__popover", { position: "static", width: "100%" }],
    [".daily-snapshot-payment--card", { "border-top-style": "solid", "border-top-width": "1px" }],
    [".daily-snapshot-payment--cash", { "border-top-width": ["", "0px"] }],
    [
      ".daily-snapshot-payment .daily-snapshot-sr-only",
      { position: "absolute", "clip-path": "inset(50%)", overflow: "hidden" },
    ],
    [
      ".daily-snapshot-sources td",
      { "text-align": "right", "font-variant-numeric": "tabular-nums" },
    ],
    [".daily-snapshot-track", { display: "flex", "overflow-x": "auto" }],
    [".daily-snapshot-records", { "min-width": "0px" }],
    [".daily-snapshot-page", { "overflow-wrap": "anywhere", "font-size": "14px" }],
    [
      ".daily-snapshot-record-facts dd",
      { "text-align": "right", "font-variant-numeric": "tabular-nums" },
    ],
    [".daily-snapshot-income strong", { "font-variant-numeric": "tabular-nums" }],
  ],
];

export const mobileScreens = [
  dailySnapshotPreview,
  [
    "营业日选择框",
    "/",
    `<div class="business-day-toolbar business-day-toolbar--compact"><section class="history-toolbar"><div class="history-date-form"><div class="business-date-field"><span>营业日</span><div class="business-date-picker"><button class="business-date-picker__trigger" aria-expanded="false"><span>2026-11-22</span><span aria-hidden="true">▾</span></button></div><div class="business-date-picker"><button class="business-date-picker__trigger" aria-expanded="true"><span>2026-11-22</span><span aria-hidden="true">▾</span></button><section class="business-date-picker__popover" role="dialog"></section></div></div></div></section></div>`,
    [
      touch(".business-date-picker__trigger"),
      [
        ".business-date-picker__trigger",
        {
          "background-color": highlightBackground,
          "border-top-width": "1px",
          "border-top-color": "rgb(27, 108, 128)",
        },
      ],
      [".business-date-picker__popover", { "border-top-color": "rgb(27, 108, 128)" }],
    ],
  ],
  [
    "记工卡快捷操作",
    "/",
    '<div class="record-card"><span class="record-card__badges"><button class="record-addon-badge"><span>＋</span></button><button class="record-discount-badge"><span>off5</span></button></span></div>',
    [
      touch(".record-addon-badge"),
      touch(".record-discount-badge"),
      [".record-addon-badge", { "min-width": { min: 44 } }],
      [".record-discount-badge", { "min-width": { min: 44 } }],
      [".record-addon-badge > span", { width: "24px", height: "24px" }],
    ],
  ],
  [
    "趋势图时段选择",
    "/finance",
    '<div class="analytics-inspection"><label><span>Inspect period / 查看时段</span><select><option>2026-11-18</option></select></label><p class="analytics-readout">Selected period / 所选时段</p></div>',
    [
      touch(".analytics-inspection select"),
      [".analytics-inspection", { "flex-wrap": "wrap" }],
      [".analytics-readout", { "overflow-wrap": "anywhere" }],
    ],
  ],
  [
    "Shared daily snapshot",
    "/share/daily-snapshot",
    dailySnapshotPreview[2].replace(
      'class="daily-snapshot-page">',
      'class="daily-snapshot-page daily-snapshot-page--shared"><div class="daily-snapshot-share-bar"><span>Massage note</span><button>中文</button></div>',
    ),
    dailySnapshotPreview[3],
  ],
  [
    "新老客选择及饼图",
    "/",
    `<section class="quick-modal"><div class="quick-service-customer-row"><label class="field-label" for="quick-service">Select service / 选择项目</label><select id="quick-service"><option>Long massage service</option></select>${customerSwitches("NEW", "MALE")}<p class="field-label quick-duration-label" id="quick-duration-label">Select duration and price / 选择时长与价格</p></div></section><section class="record-editor"><div class="record-service-fields__clock"><div class="field-label" role="group" aria-label="Start time">开始时间<span class="work-time-field"><input><input><select><option>AM</option></select></span></div>${customerSwitches("RETURNING", "FEMALE")}</div></section><button class="record-card"><strong>Service</strong><span class="record-customer-badges" aria-hidden="true"><span class="record-customer-badge" data-value="NEW">新</span><span class="record-customer-badge" data-value="MALE">男</span></span><span class="record-time">12:00–13:00</span></button><button class="record-card"><strong>Service</strong><span class="record-customer-badges" aria-hidden="true"><span class="record-customer-badge" data-value="RETURNING">老</span><span class="record-customer-badge" data-value="FEMALE">女</span></span><span class="record-time">12:00–13:00</span></button><section class="board-overview"><div class="summary-strip board-extra-metrics">${customerMix}<div class="overview-metric">Discount / 折扣总额</div><div class="overview-metric">Store income / 店铺收入</div></div></section>`,
    [
      touch(".customer-switch button"),
      ...customerPaletteChecks,
      [".customer-switch .capsule-switch__option", { color: "var(--customer-ink)" }],
      [
        ".quick-service-customer-row > .customer-switches",
        { "grid-template-columns": "minmax(0, 1fr)", "grid-area": "customers", gap: "4px" },
      ],
      [
        ".record-editor .customer-switches",
        { "grid-template-columns": "repeat(auto-fit, minmax(min(100%, 128px), 1fr))" },
      ],
      [
        ".customer-switch",
        {
          "--capsule-color": "var(--customer-tint)",
          "--capsule-border": "var(--customer-accent)",
          display: "grid",
          "grid-template-columns": "repeat(2, minmax(0, 1fr))",
          overflow: "hidden",
        },
      ],
      [".customer-switch .capsule-switch__indicator", { "pointer-events": "none" }],
      [
        ".quick-service-customer-row",
        {
          display: "grid",
          "grid-template-areas":
            '"project-label project-label" "project customers" "duration customers"',
          "align-items": "start",
        },
      ],
      [".quick-service-customer-row > select", { "grid-area": "project" }],
      [".quick-duration-label", { "grid-area": "duration", "align-self": "end" }],
      [".record-service-fields__clock", { display: "grid", "justify-items": "start" }],
      [".customer-mix-metric", { "grid-column": "1 / -1" }],
      overviewCards,
      [".board-extra-metrics > :nth-child(3)", { "grid-column": ["", "auto"] }],
      [".record-customer-badges", { display: "flex", "flex-wrap": "wrap", gap: "4px" }],
      [
        ".record-customer-badge",
        {
          color: "var(--customer-ink)",
          background: "var(--customer-tint)",
          "white-space": "nowrap",
        },
      ],
    ],
  ],
  [
    "员工小卡直接操作",
    "/",
    '<article class="employee-row"><header class="employee-header"><button class="employee-toggle" aria-expanded="true"><span class="employee-status-symbol" data-work-status="available" aria-hidden="true"></span><span><strong>Sara</strong><small class="off-duty">空闲</small></span><span class="chevron" aria-hidden="true">收起</span></button><div class="row-tools"><div class="row-actions" role="group"><button class="row-move-action" aria-label="上移">↑</button><button class="row-move-action" aria-label="下移">↓</button><button>隐藏</button></div><span class="row-work-count">0</span><button class="row-closing-action">个人日结</button></div></header></article>',
    [
      [".employee-row", { "border-radius": "8px", "box-shadow": workCardShadow }],
      [
        ".employee-header",
        { "background-color": "rgb(223, 231, 237)", "box-shadow": ["", "none"] },
      ],
      [".employee-toggle .chevron", { visibility: "hidden" }],
      touch(".employee-toggle"),
      touch(".row-actions button"),
      [".row-move-action", { "min-width": { min: 44 }, display: "inline-flex" }],
      [".row-actions", { display: "flex", "flex-wrap": "wrap" }],
    ],
  ],
  [
    "Payroll share",
    "/share/settlement",
    '<div class="settlement-share-shell"><main class="settlement-share"><section class="settlement-share-total"><div class="settlement-share-lead"><strong>$123,456.78</strong></div></section><section class="employee-settlement-records"><div class="employee-settlement-days"><section class="employee-settlement-day"><div class="employee-settlement-day-track"><article class="employee-settlement-record-card employee-settlement-record-card--summary"><dl class="employee-settlement-record-card__daily-summary"><div><dt>Wages</dt><dd>$123.45</dd></div></dl></article><article class="employee-settlement-record-card">Long service name</article></div></section></div></section></main></div>',
    [
      single(".employee-settlement-day-track"),
      single(".employee-settlement-record-card__daily-summary"),
      [".employee-settlement-days", { "max-height": "none", overflow: "visible" }],
      [".employee-settlement-record-card", { "min-width": "0px", width: "auto" }],
      [".settlement-share-lead strong", { "font-variant-numeric": "tabular-nums" }],
    ],
  ],
  [
    "快速记工时长选项",
    "/",
    `<section class="quick-modal quick-work-modal"><div class="quick-modal-content">${durationPickers}</div></section>`,
    [
      [".duration-picker--three-options", { "grid-template-columns": "repeat(3, minmax(0, 1fr))" }],
      [
        ".duration-picker button",
        { "grid-template-columns": "1fr", "padding-left": "8px", "text-align": "center" },
      ],
      [
        ".duration-picker:not(.duration-picker--three-options)",
        { "grid-template-columns": "repeat(2, minmax(0, 1fr))" },
      ],
      [".duration-picker__price", { "font-variant-numeric": "tabular-nums", "font-size": "14px" }],
      touch(".duration-picker button"),
    ],
  ],
  [
    "记工",
    "/",
    `<main class="app-shell"><section class="board-overview">${summary}</section><section class="board-panel board-empty-state"></section><div class="board-panel add-employee-panel"><select><option>选择员工</option></select></div><div class="board-store-projects"><section class="board-panel gift-card-sales gift-card-sales--empty"></section><section class="board-panel lost-customers" data-empty="false"></section></div><button class="record-card record-card--highlighted" disabled>高亮</button></main>`,
    [
      panel(".board-empty-state"),
      panel(".add-employee-panel"),
      panel(".gift-card-sales"),
      panel(".lost-customers"),
      single(".board-store-projects"),
      overviewCards,
      [".board-overview .summary-strip", { gap: "12px", overflow: "visible" }],
      [".board-extra-metrics > :nth-child(4)", { "grid-column": "1 / -1" }],
      [".overview-metric__turn", { "transform-style": "preserve-3d", "pointer-events": "none" }],
      [".overview-metric__face", { "grid-area": "1 / 1", "backface-visibility": "hidden" }],
      [".overview-metric__face--back", { transform: "rotateY(180deg)" }],
      [
        ".overview-metric__face:not([inert]) .ranking-help-button",
        { width: "44px", height: "44px", "pointer-events": "auto" },
      ],
      [".record-card--highlighted", { "background-color": highlightBackground }],
    ],
  ],
  [
    "月度汇总",
    "/finance",
    `<main class="app-shell finance-shell">${tabs}${monthlyFinance}</main>`,
    [
      panel(".monthly-finance__metric"),
      panel(".monthly-finance__panel"),
      field("input[type=month]"),
      touch(".monthly-finance__month-picker button"),
      touch(".export-link"),
      touch(".employee-subtotal-send-panel button"),
      touch(".employee-subtotal-card header button"),
      single(".monthly-finance__hero"),
      single(".monthly-finance"),
      [".monthly-finance__table", { width: "100%" }],
      [
        ".monthly-finance__table tbody tr",
        {
          "grid-template-columns": (width) =>
            width < 600 ? "repeat(3, minmax(0, 1fr))" : ["", "none"],
        },
      ],
      [".monthly-finance__table td", { "text-align": "right", "overflow-wrap": "anywhere" }],
      [
        ".monthly-finance__table td:last-child",
        { display: (width) => (width < 600 ? "flex" : ["", "table-cell"]) },
      ],
      [".monthly-finance__metric strong", { "overflow-wrap": "anywhere" }],
      [".section-tabs button", { "border-radius": "0px", "background-color": "rgba(0, 0, 0, 0)" }],
    ],
  ],
  [
    "经营分析",
    "/finance",
    `<main class="app-shell finance-shell"><section class="analytics-panel">${analyticsFilter}${analyticsOverview}<div class="analytics-hero">${analyticsCurves}${analyticsCalendar}</div><div class="analytics-grid">${analyticsWeekday}${analyticsIncome}<article class="analytics-card"><div class="analytics-scroll"><svg width="950"></svg><table class="analytics-heat-table"><tbody><tr><th>星期一</th><td><button>3</button></td></tr></tbody></table></div></article></div>${analyticsDailyReport}</section></main>`,
    [
      panel(".analytics-card"),
      panel(".analytics-overview__metric"),
      [
        ".analytics-overview__metrics",
        {
          "grid-template-columns": (width) =>
            width < 600 ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))",
        },
      ],
      [
        ".analytics-overview__metric dd",
        { "overflow-wrap": "anywhere", "font-variant-numeric": "tabular-nums" },
      ],
      single(".analytics-hero"),
      touch(".analytics-revenue-calendar header button"),
      touch(".analytics-revenue-calendar .business-date-picker__days button"),
      [
        ".analytics-revenue-calendar .business-date-picker__revenue",
        { "font-size": "12px", "white-space": "normal", "overflow-wrap": "anywhere" },
      ],
      [".finance-report-section .table-scroll", { "overflow-x": "auto" }],
      [".analytics-plot > svg", { width: "100%", "max-width": "100%" }],
      [".analytics-curve-options", { display: "flex", "flex-wrap": "wrap" }],
      touch(".analytics-curve-options label"),
      field(".analytics-income-controls select"),
      [".analytics-income-controls", { display: "flex", "flex-wrap": "wrap" }],
      [".analytics-income-legend", { display: "flex", "flex-wrap": "wrap" }],
      [".analytics-horizontal-bars", { display: "grid" }],
      [
        ".analytics-horizontal-bars .analytics-bar-value",
        { "font-size": "14px", "font-variant-numeric": "tabular-nums" },
      ],
      [".analytics-weekday-revenue .analytics-plot", { "overflow-x": ["", "visible"] }],
      [
        ".analytics-weekday-revenue .analytics-bar-value",
        { "font-size": "14px", "font-variant-numeric": "tabular-nums" },
      ],
      field(".filter-panel select"),
      single(".analytics-grid"),
      [
        ".analytics-grid > .analytics-income-bars",
        { contain: ["", "none"], "overflow-y": ["", "visible"] },
      ],
      [".analytics-grid", { "align-items": "stretch", "grid-auto-rows": ["", "auto"] }],
      [".analytics-card", { height: ["", "auto"] }],
      touch(".analytics-heat-table button"),
      [".analytics-heat-table button", { "font-size": "14px", "min-width": "44px" }],
      [
        ".filter-panel",
        {
          display: "grid",
          "grid-template-columns": (width) =>
            width <= 480 ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))",
        },
      ],
      [".analytics-date-fields", { "grid-template-columns": "repeat(2, minmax(0, 1fr))" }],
      touch(".analytics-filter-actions button"),
      [".analytics-scroll", { "overflow-x": "auto" }],
    ],
  ],
  [
    "支出",
    "/finance",
    '<main class="app-shell finance-shell"><section class="expenses-panel"><div class="expenses-filter"><div class="expenses-toolbar"><label>支出月份<input type="month"></label><button class="primary-action">新增支出</button></div></div><div class="expenses-summary"><article><strong>$1,234.56</strong></article></div><article class="expenses-item"><div></div><div class="expenses-item-actions"><button class="table-action">编辑</button></div></article></section></main>',
    [
      panel(".expenses-filter"),
      panel(".expenses-summary article"),
      field("input"),
      [
        ".expenses-summary",
        {
          "grid-template-columns": (width) => (width <= 360 ? "1fr" : "repeat(2, minmax(0, 1fr))"),
        },
      ],
      [".expenses-item", { "flex-direction": "column" }],
    ],
  ],
  [
    "日结",
    "/finance",
    `<main class="app-shell finance-shell"><div class="closing-delivery-panel"><div>发送状态</div><button class="primary-action">发送全部小结</button></div><div class="warning-list"><article>待付款</article></div>${table}</main>`,
    [single(".closing-delivery-panel"), single(".warning-list"), touch(".primary-action")],
  ],
  [
    "我的日结",
    "/finance",
    `<main class="app-shell finance-shell"><section class="personal-cash-settlement">${table}<button class="secondary-action">查看现金</button></section></main>`,
    [[".table-scroll", { "overflow-x": "auto" }], touch(".secondary-action")],
  ],
  [
    "礼物卡",
    "/finance",
    `<main class="app-shell finance-shell"><section class="finance-section gift-card-ledger"><div class="gift-card-ledger__summary"><article><span>售出总额 / Total sold</span><strong>$123,456,789.12</strong></article></div><div class="gift-card-ledger__usage-list"><article><div>记工 / Work record</div><div>核销 / Redemption</div></article></div>${table}</section></main>`,
    [
      panel(".gift-card-ledger__summary article"),
      [".gift-card-ledger__summary strong", { "overflow-wrap": "anywhere" }],
      [".gift-card-ledger__usage-list article", { "flex-direction": "column" }],
    ],
  ],
  [
    "工资结算",
    "/finance",
    '<main class="app-shell finance-shell"><section class="payroll-workspace"><div class="payroll-workspace-grid"><form class="payroll-setup"><div class="payroll-employee-list"><button>Employee / 员工</button></div><div class="settlement-calendar"><div class="settlement-calendar-days"><button class="settlement-calendar-day">25</button></div></div></form><section class="payroll-statement"><section class="settlement-ledger-summary"><div class="settlement-ledger-total"><strong>$1,234.56</strong></div><div class="settlement-source-table"><table><tbody><tr><th>刷卡＋礼物卡</th><td>$0.00</td><td>$1,234.56</td></tr></tbody></table></div></section><section class="settlement-payment"><div class="settlement-payment-amounts"><article><span>未结金额</span><strong>$1,234.56</strong></article><label>抵扣金额<input inputmode="decimal"></label><article class="payroll-paid-amount"><span>实付工资</span><strong>$1,234.56</strong></article></div></section><div class="payroll-statement-actions"><div class="employee-settlement-send-actions"><button class="primary-action">已付款 / Paid</button><button class="secondary-action">复制分享链接 / Copy share link</button></div></div></section></div></section><section class="payroll-ledger-panel"><div class="payroll-fields"><label>工资<input></label></div></section></main>',
    [
      panel(".payroll-workspace-grid"),
      single(".payroll-workspace-grid"),
      single(".settlement-payment-amounts"),
      field(".settlement-payment input"),
      touch(".payroll-employee-list button"),
      touch(".settlement-calendar-day"),
      touch(".employee-settlement-send-actions button"),
      [
        ".settlement-source-table td",
        { "text-align": "right", "font-size": "14px", "font-variant-numeric": "tabular-nums" },
      ],
      single(".payroll-fields"),
    ],
  ],
  [
    "店铺设置目录",
    "/manage",
    `<main class="app-shell manage-shell">${tabs}<section class="manage-section store-settings-layout"><nav class="manage-card store-settings-directory"><button class="store-settings-entry"><span><strong>工资与现金</strong><small>Resets every Wednesday</small></span><svg></svg></button></nav></section></main>`,
    [panel(".manage-card"), single(".store-settings-layout"), touch(".store-settings-entry")],
  ],
  [
    "店铺设置分组",
    "/manage",
    `<main class="app-shell manage-shell">${tabs}<section class="manage-section store-settings-layout has-selection"><nav class="manage-card store-settings-directory"><button class="store-settings-entry">排工与通知</button></nav><section class="store-settings-detail"><button class="store-settings-back">返回设置</button><h2>排工与通知</h2><form class="manage-card store-settings-form"><section class="store-settings-group"><section class="store-setting-rule"><div class="store-setting-rule__header"><div><h3>Send tomorrow’s dispatch automatically</h3><p>Send tomorrow’s staff order in the store’s time zone.</p></div><label class="inline-check"><input type="checkbox">开启</label></div><div class="manage-form-grid store-setting-fields"><label>接收号码<input type="tel"></label><label>每日发送时间<input type="time"></label><label>排位规则<select><option>首位轮到队尾</option></select></label></div></section></section><div class="store-settings-actions"><button class="primary-action">保存本组设置</button></div></form><section class="manage-card store-device"><h2>Mac 信息发送设备</h2></section></section></section></main>`,
    [
      panel(".store-settings-form"),
      single(".store-settings-layout"),
      single(".store-setting-fields"),
      [".store-settings-directory", { display: "none" }],
      field(".manage-form-grid input"),
      field("select"),
      touch(".store-settings-back"),
      touch(".store-setting-rule__header .inline-check"),
      [".section-tabs button", { "border-radius": "0px" }],
    ],
  ],
  [
    "成员目录",
    "/manage",
    '<main class="app-shell manage-shell"><div class="members-master-detail"><aside class="members-directory"><div class="members-toolbar"><div class="members-toolbar__controls"><label class="members-search"><input type="search"></label><select><option>全部角色</option></select></div></div><div class="members-roster"><button class="members-roster-item"><span class="members-identity"><strong>Long employee name</strong></span></button></div></aside></div></main>',
    [
      panel(".members-directory"),
      field("input"),
      [
        ".members-roster",
        {
          display: "grid",
          "grid-template-columns": "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
          "max-height": "none",
        },
      ],
    ],
  ],
  [
    "每周排工与成员管理窗口",
    "/",
    '<main class="app-shell"><div class="add-employee-panel"><div class="add-employee-panel__controls"><button class="secondary-action weekly-dispatch-trigger">每周排工</button><label class="field-label">手动添加员工到今日表格<select><option>选择员工</option></select></label><div class="add-employee-actions"><button class="secondary-action">添加员工</button><div class="ranking-action-group"><button class="secondary-action">重新生成今日顺序</button><button class="ranking-help-button">?</button></div></div></div><button class="secondary-action weekly-dispatch-members" aria-label="成员管理"></button></div><dialog open class="board-delivery-dialog member-management-dialog"><header class="modal-heading"><h2>成员管理</h2><button class="close-button">关闭</button></header><div class="member-management-dialog__body"></div></dialog></main>',
    [
      [
        ".add-employee-panel",
        { display: "flex", "flex-direction": ["", "row"], "flex-wrap": ["", "nowrap"] },
      ],
      [
        ".add-employee-panel__controls",
        { display: "flex", "overflow-x": "auto", "flex-wrap": ["", "nowrap"] },
      ],
      [".add-employee-actions", { display: "flex", "flex-wrap": ["", "nowrap"] }],
      touch(".weekly-dispatch-members"),
      [".member-management-dialog", { "flex-direction": "column", overflow: "hidden" }],
      [".member-management-dialog__body", { "overflow-y": "auto" }],
      touch(".close-button"),
    ],
  ],
  [
    "成员详情",
    "/manage",
    '<main class="app-shell manage-shell"><div class="members-master-detail has-selection"><aside class="members-directory"></aside><section class="member-detail"><button class="member-detail__back table-action">返回员工列表</button><form class="member-sheet__body"><fieldset class="member-settings-group"><legend>日结短信</legend><div class="member-settings-group__body"><div class="member-settings-grid"><label>短信号码<input type="tel"><small>号码说明</small></label><label>图片语言<select><option>使用店铺默认</option></select></label></div></div></fieldset></form></section></div></main>',
    [
      panel(".member-detail"),
      [".members-directory", { display: "none" }],
      [".member-detail__back", { display: "inline-flex" }],
      [
        ".member-settings-grid label",
        { display: "flex", "flex-direction": "column", "align-self": "start" },
      ],
      field("input"),
      field("select"),
    ],
  ],
  [
    "项目与提成",
    "/manage",
    `<main class="app-shell manage-shell"><section class="manage-card"><section class="catalog-group">
    <form class="catalog-create catalog-create--service">${catalogDurationPricing()}</form>
    <article class="catalog-item"><div class="catalog-item-heading catalog-item-heading--editing"><div class="catalog-summary-name">
      <button class="catalog-move-handle" type="button">↕</button><div class="catalog-summary-title"><strong>Service name</strong></div></div>
      <div class="catalog-item-actions"><div class="catalog-order-actions"><button class="secondary-action compact">↑</button><button class="secondary-action compact">↓</button></div><button class="secondary-action compact">Collapse</button></div></div>
      <div class="catalog-edit-panel catalog-edit-panel--service">${catalogDurationPricing(true)}
        <div class="catalog-edit-actions"><button class="table-action danger">Delete service</button>
          <div class="catalog-edit-actions__save"><button class="secondary-action compact">Cancel</button><button class="primary-action compact">Save changes</button></div></div>
      </div></article></section></section></main>`,
    [
      panel(".manage-card"),
      single(".catalog-create"),
      field("input"),
      touch(".catalog-move-handle"),
      touch(".catalog-price-option-row .danger-link"),
      touch(".catalog-price-options-edit .secondary-action"),
      touch(".catalog-edit-actions button"),
      touch(".catalog-item-heading--editing .catalog-item-actions button"),
      [".catalog-item-heading--editing", { "flex-direction": "row" }],
      [
        ".catalog-edit-panel",
        {
          "grid-template-columns": (width) =>
            width <= 600
              ? "minmax(0, 1.35fr) minmax(0, 1fr)"
              : "minmax(0, 1.65fr) minmax(0, 1fr) minmax(0, .85fr) auto",
        },
      ],
      [
        ".catalog-create .catalog-price-option-row",
        {
          "grid-template-columns": (width) =>
            width <= 600
              ? "repeat(2, minmax(0, 1fr))"
              : "minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) minmax(4rem, auto)",
        },
      ],
      [
        ".catalog-price-options-edit--compact",
        { "--catalog-price-columns": "minmax(0,.85fr) minmax(0,1.15fr) minmax(0,1fr) 44px" },
      ],
      [
        ".catalog-edit-panel .catalog-price-option-row",
        { "grid-template-columns": "var(--catalog-price-columns)" },
      ],
      [".catalog-edit-panel .catalog-price-option-label", { "grid-column": "span 2" }],
      [".catalog-move-handle", { width: "44px", "touch-action": "none" }],
    ],
  ],
  [
    "记工机器人",
    "/manage",
    '<main class="app-shell manage-shell"><section class="manage-section work-bot-panel"><section class="manage-card"><textarea>用语</textarea></section><section class="manage-card"><div class="work-bot-member"><div class="work-bot-member__identity">员工</div><span class="work-bot-member__status">空闲</span><div class="work-bot-member__actions"><button class="table-action">核实身份并开启数据访问</button><button class="table-action">解除</button></div></div></section></section></main>',
    [
      panel(".manage-card"),
      [".work-bot-panel", { "grid-template-columns": ["1fr", "minmax(0, 1fr)", ""] }],
      touch(".table-action"),
    ],
  ],
  [
    "业务回收站",
    "/manage",
    `<main class="app-shell manage-shell"><section class="manage-section"><section class="manage-card">${responsiveRecords}</section></section></main>`,
    [
      panel(".manage-card"),
      panel(".mobile-data-card"),
      [".desktop-data-view", { display: "none" }],
      [".mobile-data-view", { display: "block" }],
      [".record-facts dd", { "font-size": ["1rem", "16px"], "white-space": "normal" }],
      touch(".table-action"),
    ],
  ],
  [
    "数据导入导出",
    "/manage",
    '<main class="app-shell manage-shell"><section class="manage-card data-operations"><div class="data-operations-grid"><section><label>导出内容<select><option>脱敏演示数据</option></select></label><button class="secondary-action">下载数据文件</button></section><section><label>选择 JSON 文件<input type="file"></label></section></div><section class="data-import-preview"><dl class="record-facts"><div><dt>目标店铺</dt><dd>Long store name / 目标店铺</dd></div></dl><label>输入店名<input></label><button class="secondary-action danger">确认覆盖导入</button></section></section></main>',
    [
      panel(".manage-card"),
      single(".data-operations-grid"),
      field("input:not([type=file])"),
      field("select"),
      touch("button"),
      [".data-import-preview", { "overflow-wrap": "anywhere" }],
    ],
  ],
  [
    "审计记录",
    "/manage",
    '<main class="app-shell manage-shell"><section class="manage-card"><form class="audit-filters"><label>日期<input type="date"></label><label>操作<select><option>全部</option></select></label></form><div class="audit-detail"><div><section><pre>Previous state</pre></section><section><pre>Next state</pre></section></div></div></section></main>',
    [
      panel(".manage-card"),
      field("input"),
      field("select"),
      single(".audit-detail > div"),
      [".audit-detail pre", { overflow: "auto" }],
    ],
  ],
  [
    "个人资料",
    "/profile",
    `<main class="app-shell manage-shell profile-shell"><div class="profile-layout"><section class="manage-card profile-stores"></section><section class="manage-card profile-account"><form class="profile-account-group"><div class="manage-form-grid profile-password-grid"><label>密码<input type="password"></label></div></form></section></div></main>`,
    [
      panel(".manage-card"),
      [
        ".profile-layout",
        { display: "grid", "grid-template-columns": ["none", "1fr", "minmax(0, 1fr)"] },
      ],
      single(".profile-password-grid"),
      field("input"),
    ],
  ],
  [
    "AI 助手",
    "/assistant",
    '<main class="app-shell"><section class="assistant-layout"><aside class="assistant-examples"></aside><section class="chat-panel"><form class="chat-composer"><textarea></textarea><div class="composer-actions"><button class="voice-button">语音输入</button><button class="primary-action">发送</button></div></form></section></section></main>',
    [
      panel(".chat-panel"),
      single(".assistant-layout"),
      touch(".voice-button"),
      touch(".primary-action"),
    ],
  ],
  [
    "登录",
    "/login",
    '<main class="login-page"><header class="login-brand">Massage note</header><section class="login-card"><form><div class="phone-field"><span>+1</span><input type="tel"></div><button class="primary-action">登录</button></form></section></main>',
    [
      panel(".login-card"),
      single(".login-page"),
      [".phone-field", { height: "44px", "border-radius": "6px" }],
      ["input", { "font-size": "16px", "min-height": "0px" }],
      touch(".primary-action"),
    ],
  ],
  [
    "初始化",
    "/",
    `<main class="center-page"><section class="setup-card"><div class="choice-grid"><button>创建店铺</button><button>加入店铺</button></div><div class="setup-line setup-line--service">${form}</div><div class="setup-price-option-row"><input><input><button class="danger-link">移除</button></div></section></main>`,
    [panel(".setup-card"), single(".choice-grid"), single(".setup-line"), field("input")],
  ],
  [
    "使用帮助",
    "/help",
    '<main class="help-shell"><div class="help-grid"><details class="help-card" open><summary>使用指南</summary><p>说明</p></details></div></main>',
    [panel(".help-card"), single(".help-grid")],
  ],
  [
    "隐私政策",
    "/privacy",
    '<main class="help-shell privacy-shell"><header class="help-hero"><div><h1>隐私政策</h1><p class="privacy-updated">最后更新</p></div></header><div class="privacy-sections"><section class="help-card"><h2>我们收集的信息</h2><dl class="help-facts"><div><dt>Firebase Authentication（Google）</dt><dd>Long provider description / 很长的服务商说明</dd></div></dl><p>说明</p></section></div></main>',
    [panel(".help-card"), single(".privacy-sections")],
  ],
  [
    "离线",
    "/offline",
    '<main class="center-page"><section class="setup-card"><a class="primary-action offline-refresh">联网后刷新页面</a></section></main>',
    [panel(".setup-card"), touch(".primary-action")],
  ],
  [
    "卖卡/跑客状态",
    "/",
    `<main class="app-shell">${projectStates}<section class="board-panel lost-customers"><ul class="lost-customers__list"><li><button class="lost-customer-card--walk-in"><span class="lost-customers__walk-in-icon"><svg class="ui-icon"></svg></span><time>10:00 AM</time><span>999 位</span><span class="lost-customers__note">Long note / 很长的跑客备注</span></button></li></ul><form class="lost-customers__form"><button class="secondary-action compact lost-customers__walk-in-toggle" aria-pressed="true">Walk-in</button></form></section></main>`,
    [
      single(".board-store-projects"),
      panel(".gift-card-sales"),
      panel(".lost-customers"),
      [".lost-customer-card--walk-in", { position: "relative", "padding-right": "40px" }],
      [".lost-customers__walk-in-icon", { position: "absolute", top: "10px", right: "10px" }],
      [".lost-customers__walk-in-icon .ui-icon", { width: "16px", height: "16px" }],
      touch(".lost-customers__walk-in-toggle"),
    ],
  ],
  [
    "记工编辑弹层",
    "/",
    '<div class="modal-backdrop"><section class="record-editor"><header class="modal-heading sticky-heading"><h2>Long service name / 很长的项目名称</h2><div class="record-editor-heading-actions"><button class="highlight-toggle dispatch-excluded-toggle active">Exclude from rotation / 不算排工</button><button class="highlight-toggle">Highlight / 高亮标记</button><button class="close-button">关闭</button></div></header><div class="record-editor-main"><section class="record-payment-section"><label class="field-label">大费<input inputmode="decimal"></label></section><section class="record-service-section"><label class="field-label">项目<select><option>服务</option></select></label></section></div><div class="editor-actions"><button class="delete-record delete-record--confirming" aria-label="确认删除"><span class="delete-record__label" aria-hidden="true">删除记录</span><span class="delete-record__confirmation">确认删除</span></button><div class="editor-save-actions"><button class="save-record">保存</button></div></div></section></div>',
    [
      [".record-editor .sticky-heading", { position: "sticky", "flex-wrap": "nowrap" }],
      [
        ".record-editor-heading-actions",
        { display: "flex", "max-width": "100%", "min-width": "0px" },
      ],
      touch(".record-editor-heading-actions > button"),
      [".record-editor-heading-actions > button", { "min-width": { min: 44 } }],
      single(".record-editor-main"),
      field("input"),
      field("select"),
      touch(".delete-record"),
      [
        ".delete-record--confirming",
        {
          display: "inline-grid",
          "background-color": "rgb(217, 45, 32)",
          color: "rgb(255, 255, 255)",
        },
      ],
      [".delete-record__label", { opacity: "0" }],
      [".delete-record__confirmation", { opacity: "1" }],
      touch(".save-record"),
    ],
  ],
  [
    "不算排工与高亮混排",
    "/",
    '<div class="record-track"><button class="add-record">新增记工</button><button class="record-card record-card--right-group excluded-first" disabled>不算排工</button><button class="record-card record-card--right-group record-card--highlighted">高亮</button><button class="record-card record-card--right-group excluded-last">不算排工</button></div><div class="record-track"><button class="record-card record-card--right-group excluded-only" disabled>不算排工</button></div>',
    [
      [".excluded-first", { "margin-left": "auto", "background-color": "rgb(255, 255, 255)" }],
      [".excluded-only", { "margin-left": "auto", "background-color": "rgb(255, 255, 255)" }],
      [".excluded-last", { "margin-left": "0", "background-color": "rgb(255, 255, 255)" }],
      [
        ".record-card--highlighted",
        { "margin-left": "0", "background-color": highlightBackground },
      ],
    ],
  ],
  // Check scoped palette tokens directly: jsdom does not resolve element-level background var() values.
  [
    "快速记工占位弹层",
    "/",
    '<div class="modal-backdrop modal-backdrop--quick-work"><section class="quick-modal quick-work-modal" data-quick-mode="NORMAL"><div class="modal-heading"><div><h2>Long employee name / 很长的员工姓名</h2></div><button class="secondary-action quick-detailed-entry">详细记工</button><button class="close-button">关闭</button><div class="modal-heading__actions"><div class="capsule-switch quick-mode-switch" role="radiogroup" aria-label="记工模式"><span class="capsule-switch__indicator" aria-hidden="true"></span><button class="capsule-switch__option" role="radio" aria-checked="true"><span class="capsule-switch__label">Normal rotation / 正常排工</span></button><button class="capsule-switch__option" role="radio" aria-checked="false"><span class="capsule-switch__label">Placeholder / 占位</span></button><button class="capsule-switch__option" role="radio" aria-checked="false"><span class="capsule-switch__label">Exclude from rotation / 不算排工</span></button><button class="capsule-switch__option" role="radio" aria-checked="false"><span aria-hidden="true">★</span><span class="capsule-switch__label">Highlight / 高亮标记</span></button></div></div></div><div class="quick-modal-content"><span class="work-time-field"><input><input><select><option>AM</option></select></span></div></section></div><section class="quick-modal quick-work-modal mode-placeholder" data-quick-mode="PLACEHOLDER"></section><section class="quick-modal quick-work-modal mode-excluded" data-quick-mode="DISPATCH_EXCLUDED"></section><section class="quick-modal quick-work-modal mode-highlighted" data-quick-mode="HIGHLIGHTED"></section><div class="work-record-toasts"><div class="work-record-toast"><div class="work-record-toast__message" role="status">Work record deleted / 记工已删除</div><button class="secondary-action work-record-toast__undo">Undo / 撤销</button><div class="work-record-toast__progress"></div></div></div><div class="screen-feedback screen-feedback--error is-leaving" role="alert">Conflict / 版本冲突</div><div class="work-record-delete-motion" aria-hidden="true"><div class="work-record-delete-motion__card"><button class="record-card">Deleted card / 已删除记工</button></div><canvas></canvas></div><div class="work-record-save-motion" data-renderer="canvas" role="status"><span class="work-record-save-motion__status">Saving work record / 正在保存记工</span><div class="work-record-save-motion__stage"><div class="work-record-save-motion__slot"></div><canvas></canvas></div><div class="work-record-save-motion__fallback"></div></div><div class="work-record-save-motion" data-renderer="fallback"><div class="work-record-save-motion__fallback"></div></div>',
    [
      [".modal-backdrop--quick-work", { "grid-template-rows": "minmax(0, 1fr)" }],
      [
        ".modal-backdrop--quick-work > .quick-work-modal",
        {
          display: "flex",
          "flex-direction": "column",
          "align-self": "start",
          "max-height": "100%",
          overflow: "hidden",
        },
      ],
      [".modal-heading", { "flex-wrap": "wrap" }],
      [".modal-heading__actions", { "flex-wrap": "wrap" }],
      [".quick-modal-content", { "overflow-y": "auto" }],
      [".quick-detailed-entry", { "flex-shrink": "0" }],
      touch(".quick-detailed-entry"),
      touch(".capsule-switch__option"),
      [
        ".quick-mode-switch",
        {
          display: "grid",
          "grid-template-columns": "repeat(4, minmax(0, 1fr))",
          overflow: "hidden",
        },
      ],
      [".capsule-switch__label", { "overflow-wrap": "anywhere" }],
      [".capsule-switch__indicator", { "pointer-events": "none", "border-radius": "999px" }],
      [".quick-work-modal[data-quick-mode]", { "background-color": "var(--quick-mode-color)" }],
      [".quick-work-modal[data-quick-mode=NORMAL]", { "--quick-mode-color": "#ffffff" }],
      [".mode-placeholder", { "--quick-mode-color": "#f0f1f0" }],
      [".mode-excluded", { "--quick-mode-color": "#fff8e3" }],
      [".mode-highlighted", { "--quick-mode-color": "#e5f1f3" }],
      [
        ".work-record-toasts",
        {
          position: "fixed",
          top: "max(24px, env(safe-area-inset-top))",
          left: "50%",
          transform: "translateX(-50%)",
          "pointer-events": "none",
        },
      ],
      [".work-record-toast", { "background-color": "rgb(255, 255, 255)" }],
      [".work-record-toast__progress", { height: "3px", "background-color": "rgb(33, 97, 63)" }],
      [".work-record-toast__undo", { "pointer-events": "auto" }],
      touch(".work-record-toast__undo"),
      [".screen-feedback--error", { right: "max(16px, env(safe-area-inset-right))" }],
      [".screen-feedback.is-leaving", { opacity: "0" }],
      [
        ".work-record-delete-motion",
        { position: "fixed", overflow: "hidden", "pointer-events": "none", "z-index": "50" },
      ],
      [".work-record-delete-motion__card", { position: "fixed" }],
      [
        ".work-record-save-motion",
        { position: "fixed", "pointer-events": "none", "z-index": "50" },
      ],
      [".work-record-save-motion__stage", { position: "fixed", overflow: "hidden" }],
      [".work-record-save-motion__slot", { position: "fixed" }],
      [
        ".work-record-save-motion[data-renderer=canvas] .work-record-save-motion__fallback",
        { display: "none" },
      ],
      [
        ".work-record-save-motion[data-renderer=fallback] .work-record-save-motion__fallback",
        { display: "block", width: "48px", height: "48px" },
      ],
      [".work-record-save-motion__status", { "clip-path": "inset(50%)" }],
      touch(".close-button"),
      field("input"),
    ],
  ],
  [
    "后台保存提示",
    "/",
    '<div class="work-save-count" role="status">Saving 12 records / 正在保存 12 笔</div><aside class="work-save-results"><section class="work-save-result work-save-result--failed"><strong>Long store and employee name / 很长的店铺员工姓名 · 2026-10-28</strong><p>Save failed; form retained / 保存失败，填写内容已保留</p><button class="secondary-action compact">Restore form / 恢复填写内容</button></section></aside>',
    [
      [".work-save-count", { position: "fixed", "pointer-events": "none" }],
      [".work-save-results", { position: "fixed", "overflow-y": "auto", "pointer-events": "none" }],
      [
        ".work-save-result",
        { "overflow-wrap": "anywhere", "pointer-events": "auto", "min-width": "0px" },
      ],
      touch(".secondary-action"),
    ],
  ],
  [
    "占位小卡及删除弹层",
    "/",
    '<div class="record-track"><div class="record-card record-card--placeholder" role="group" aria-label="占位" aria-describedby="placeholder-time-placeholder"><time id="placeholder-time-placeholder" class="record-time record-placeholder-time" datetime="2026-10-06T15:00:00.000Z">11:00 AM</time><svg class="record-placeholder-lines"><line></line><line></line></svg><button class="delete-record record-placeholder-delete">Delete placeholder</button></div></div><dialog class="board-delivery-dialog placeholder-delete-dialog" open><div class="modal-heading"><h2>删除占位</h2><button class="close-button">取消</button></div><button class="delete-record">删除占位</button></dialog>',
    [
      [
        ".record-card--placeholder",
        {
          "border-radius": "6px",
          "background-color": "rgb(255, 255, 255)",
          "min-height": { min: 132 },
          overflow: "hidden",
        },
      ],
      [
        ".record-placeholder-time",
        {
          position: "relative",
          "z-index": "1",
          "background-color": "rgb(255, 255, 255)",
          "align-self": "flex-start",
        },
      ],
      [
        ".record-placeholder-lines",
        { position: "absolute", width: "100%", height: "100%", "pointer-events": "none" },
      ],
      [
        ".record-placeholder-delete",
        {
          position: "absolute",
          "inset-inline-start": "50%",
          "inset-block-end": "10px",
          "background-color": "rgb(255, 240, 239)",
        },
      ],
      touch(".record-placeholder-delete"),
      touch(".close-button"),
      touch(".delete-record"),
    ],
  ],
  [
    "待结账与高亮小卡",
    "/",
    `<div class="record-track">
    <button class="record-card record-card--pending"><span class="record-pending-badge">待结账</span></button>
    <button class="record-card record-card--pending record-card--highlighted" disabled><span class="record-pending-badge">待结账</span></button>
  </div>`,
    [
      [
        ".record-card--pending:not(.record-card--highlighted)",
        { "background-color": "rgb(255, 255, 255)" },
      ],
      [".record-card--highlighted", { "background-color": highlightBackground }],
      [".record-pending-badge", { "background-color": "rgba(0, 0, 0, 0)" }],
    ],
  ],
  [
    "每周排工弹层",
    "/",
    `<dialog class="board-delivery-dialog weekly-dispatch-dialog" open>
      <div class="modal-heading"><h2>Weekly schedule</h2></div>
      <div class="weekly-dispatch-table-wrap"><table class="weekly-dispatch-table"><tbody><tr><td><input type="checkbox"></td></tr></tbody></table></div>
      <footer class="modal-actions">
        <button class="secondary-action">Restore automatic rotation</button>
        <div class="weekly-dispatch-actions"><button class="secondary-action">Cancel</button><button class="primary-action">Save settings</button></div>
      </footer>
    </dialog>`,
    [
      [".weekly-dispatch-dialog", { display: "flex", "flex-direction": "column" }],
      [".weekly-dispatch-table-wrap", { overflow: "auto", "min-height": "0px" }],
      [".modal-actions", { "flex-wrap": "wrap", "padding-top": "12px", "flex-shrink": "0" }],
      [".weekly-dispatch-actions", { display: "flex", "margin-inline-start": "auto" }],
      touch(".weekly-dispatch-actions .secondary-action"),
      touch(".weekly-dispatch-actions .primary-action"),
    ],
  ],
  [
    "成员确认弹层",
    "/manage",
    '<dialog class="member-sheet" open><form class="member-sheet__body"><fieldset class="member-settings-group"><div class="member-settings-group__body"><label>姓名<input></label></div></fieldset></form><div class="member-sheet__footer"><button class="primary-action">保存员工</button></div></dialog>',
    [
      [".member-sheet", { "border-radius": "12px", display: "flex", overflow: "hidden" }],
      field("input"),
      touch(".primary-action"),
    ],
  ],
  [
    "浮动助手",
    "/",
    '<div class="ai-dialog-root"><section class="floating-ai-dialog"><form class="chat-composer floating-ai-composer"><textarea></textarea><div class="composer-actions"><button class="voice-button">语音输入</button><button class="primary-action">发送</button></div></form></section></div>',
    [["textarea", { "font-size": "16px" }], touch(".voice-button"), touch(".primary-action")],
  ],
  [
    "手机导航",
    "/",
    `<main class="app-shell"><div class="app-nav-space"><nav class="bottom-nav"><div class="app-nav-links app-nav-links--with-ai">${Array.from({ length: 5 }, () => '<div class="app-nav-group"><a class="bottom-nav__item"><span class="app-nav-label">店铺设置 / Store settings</span></a></div>').join("")}</div></nav></div></main>`,
    [
      [".app-nav-links", { "grid-template-columns": "repeat(5, minmax(0, 1fr))" }],
      [".app-nav-label", { display: "inline" }],
      touch(".bottom-nav__item"),
    ],
  ],
  [
    "工作台顶栏",
    "/",
    '<header class="app-utility-bar workspace-toolbar"><a class="workspace-brand" href="/">Massage note</a><div class="workspace-utilities"><select class="store-switcher" aria-label="切换店铺"><option>店铺名称 / A long store name</option></select><button class="workspace-language-button" aria-label="切换为英文"></button></div></header>',
    [
      field(".store-switcher"),
      [".store-switcher", { "text-overflow": "ellipsis" }],
      touch(".workspace-language-button"),
      [".workspace-language-button", { width: "44px", "border-radius": "50%", flex: "0 0 auto" }],
    ],
  ],
  [
    "独立页面设置菜单",
    "/",
    '<div class="app-utility-bar utility-toolbar"><div class="workspace-utilities"><button class="workspace-menu-trigger">界面设置</button></div><dialog class="workspace-menu" open><div class="workspace-menu-body"><div class="language-switcher"><button>English</button></div></div></dialog></div>',
    [
      touch(".workspace-menu-trigger"),
      touch(".workspace-menu-body .language-switcher button"),
      [
        ".workspace-menu-body > .language-switcher",
        { display: "flex", width: "100%", "grid-row": "3" },
      ],
    ],
  ],
  [
    "员工选择与排位解释",
    "/",
    dialog("board-delivery-dialog employee-picker-dialog") +
      dialog("board-delivery-dialog ranking-explanation-dialog"),
    [touch(".close-button")],
  ],
  [
    "排位规则说明",
    "/manage",
    `<div class="manage-form-grid store-setting-fields"><div class="dispatch-rule-field"><label>排位规则<select><option>Full-time / part-time rotation</option></select></label><button class="ranking-help-button dispatch-rule-help-button">?</button></div></div>${dialog("board-delivery-dialog ranking-explanation-dialog dispatch-rule-help-dialog", '<figure class="dispatch-rule-example"><div class="dispatch-rule-example-day"><strong>周一</strong><div><ol><li>1 Anna</li><li>2 Lily</li></ol><p>Lily moves forward to second.</p></div></div></figure>')}`,
    [
      field("select"),
      touch(".dispatch-rule-help-button"),
      touch(".close-button"),
      [
        ".dispatch-rule-example-day",
        {
          "grid-template-columns": (width) =>
            width <= 480 ? "minmax(0, 1fr)" : "2.5rem minmax(0, 1fr)",
        },
      ],
      [".dispatch-rule-example-day ol", { "flex-wrap": "wrap" }],
    ],
  ],
  [
    "日结个人详情与短信队列",
    "/",
    dialog("employee-closing-modal") + dialog("board-delivery-dialog", "<p>发送中 / Sending</p>"),
    [touch(".close-button")],
  ],
  [
    "礼物卡销售弹层",
    "/",
    dialog(
      "quick-modal gift-card-sale-modal",
      '<div class="gift-card-sale-form"><input inputmode="decimal"></div>',
    ),
    [touch(".close-button"), ["input", { "min-height": "44px" }]],
  ],
  [
    "财务明细与发送历史",
    "/finance",
    dialog("finance-details", responsiveRecords, "finance-details__heading") +
      dialog("settlement-delivery-modal", "<p>等待送达 / Awaiting delivery</p>"),
    [touch(".close-button"), panel(".mobile-data-card")],
  ],
  [
    "支出详情、编辑与工资编辑",
    "/finance",
    dialog("expenses-editor") + dialog("payroll-edit-modal"),
    [touch(".close-button"), ["input", { "min-height": "44px" }]],
  ],
];

function mediaMatches(query, width) {
  return query.split(",").some((branch) => {
    if (/prefers-reduced-motion|hover:\s*hover|pointer:\s*fine/.test(branch)) return false;
    return Array.from(branch.matchAll(/\((min|max)-width:\s*([\d.]+)px\)/g)).every(
      ([, bound, value]) => (bound === "min" ? width >= Number(value) : width <= Number(value)),
    );
  });
}

export function stylesAtWidth(sources, width) {
  const trees = sources.map(({ name, css }) => postcss.parse(css, { from: name }));
  const tokens = {};
  for (const tree of trees)
    tree.walkRules(":root", (rule) =>
      rule.walkDecls((decl) => {
        tokens[decl.prop] = decl.value;
      }),
    );
  const substitute = (value) => {
    for (let i = 0; i < 10 && /var\(/.test(value); i++)
      value = value.replace(
        /var\((--[\w-]+)(?:,\s*([^()]+))?\)/g,
        (original, key, fallback) => tokens[key] ?? fallback ?? original,
      );
    return value;
  };
  const rules = [];
  for (const tree of trees)
    tree.walkRules((rule) => {
      for (let parent = rule.parent; parent?.type !== "root"; parent = parent?.parent) {
        if (
          parent.type === "atrule" &&
          (parent.name !== "media" || !mediaMatches(parent.params, width))
        )
          return;
      }
      // jsdom applies one specificity to comma groups; split them to match CSS cascade semantics.
      for (const selector of rule.selectors) {
        const copy = rule.clone({ selector });
        copy.walkDecls((decl) => {
          decl.value = substitute(decl.value);
        });
        rules.push(copy.toString());
      }
    });
  return rules.join("\n");
}

// jsdom returns a declaration as written, so compare values without their formatting:
// line breaks, spaces around commas and brackets, and the optional zero before a decimal point.
function canonicalValue(value) {
  if (typeof value !== "string") return value;
  return value
    .replace(/\s+/g, " ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\s*,\s*/g, ", ")
    .replace(/(^|[^\d.])0\.(\d)/g, "$1.$2")
    .trim();
}

export function checkMobileUi(sources, widths = mobileWidths) {
  const issues = [];
  for (const width of widths) {
    const dom = new JSDOM(
      `<html><style>${stylesAtWidth(sources, width)}</style>${mobileScreens.map(([name, , html], i) => `<div data-screen="${i}" aria-label="${name}">${html}</div>`).join("")}`,
    );
    try {
      for (const [index, [name, , , checks]] of mobileScreens.entries()) {
        const screen = dom.window.document.querySelector(`[data-screen="${index}"]`);
        for (const [selector, properties] of checks) {
          // Desktop-like grids above 600px are intentional on wider landscape phones.
          if (
            width > 600 &&
            [
              ".board-store-projects",
              ".warning-list",
              ".gift-card-ledger__usage-list article",
              ".payroll-fields",
              ".catalog-create",
              ".audit-detail > div",
              ".choice-grid",
              ".setup-line",
              ".editor-grid",
            ].includes(selector)
          )
            continue;
          if (width > 700 && selector === ".help-grid") continue;
          const elements = screen.querySelectorAll(selector);
          if (!elements.length) throw new Error(`${name}: missing fixture selector ${selector}`);
          for (const element of elements) {
            const style = dom.window.getComputedStyle(element);
            for (const [property, expectation] of Object.entries(properties)) {
              const expected = typeof expectation === "function" ? expectation(width) : expectation;
              const actual = style.getPropertyValue(property);
              const matches =
                expected?.min !== undefined
                  ? actual.endsWith("px") && Number.parseFloat(actual) >= expected.min
                  : (Array.isArray(expected) ? expected : [expected])
                      .map(canonicalValue)
                      .includes(canonicalValue(actual));
              if (!matches)
                issues.push(
                  `${width}px ${name} ${selector}: ${property} = ${actual}, expected ${JSON.stringify(expected)}`,
                );
            }
          }
        }
      }
    } finally {
      dom.window.close();
    }
  }
  return issues;
}

async function main() {
  const pages = (await readdir(resolve(root, "apps/web/app"), { recursive: true })).filter((name) =>
    /(^|\/)page\.tsx$/.test(name),
  );
  const covered = new Set(mobileScreens.map(([, route]) => route));
  for (const page of pages) {
    const route = page === "page.tsx" ? "/" : `/${dirname(page)}`;
    if (!covered.has(route)) throw new Error(`Mobile UI fixture missing for route ${route}`);
  }
  const sources = await Promise.all(
    uiStyleFiles.map(async (name) => ({
      name,
      css: await readFile(resolve(root, "apps/web/app", name), "utf8"),
    })),
  );
  const issues = checkMobileUi(sources);
  if (issues.length) throw new Error(`Mobile UI styles failed:\n${issues.join("\n")}`);
  console.log(
    `手机样式检查通过：${pages.length} 个路由、${mobileScreens.length} 组页面/分区，${mobileWidths.join("/")}px。代码检查不包含浏览器视觉验收。`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
