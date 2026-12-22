import { appHref } from "../../lib/demo-mode";
import { showWorkBot } from "../../lib/work-bot-visibility";
import type { Metadata } from "next";
import { HelpTopics } from "./help-topics";

export const metadata: Metadata = {
  title: "使用帮助｜Massage note",
  description: "Massage note的记工、金额、结算和权限说明",
};

const moneyRows = [
  ["大费基数", "主要项目金额 + 所有额外项目金额。它是未扣折扣前的项目业绩，也是提成计算的基础。"],
  [
    "营业额",
    "折后大费业绩 − 礼物卡大费 + 卖卡实收，不含小费。卖卡时计入，用卡服务金额不重复计入；服务业绩与员工工资正常计算。",
  ],
  ["折后大费业绩", "大费基数 − 折扣总额。它表示应用折扣后的项目业绩，最低为 0。"],
  [
    "实际收到大费",
    "现金大费 + 刷卡大费 + 礼物卡大费。它来自实际付款，可与折后大费业绩不同；系统会醒目标出差额。",
  ],
  ["小费总额", "现金小费 + 刷卡小费 + 礼物卡小费。小费不参与项目提成。"],
  [
    "客人总付款",
    "月度汇总中为实际收到大费 + 小费总额 + 礼物卡销售实际收款；单条记工仍只显示该次服务与小费。",
  ],
  ["礼物卡销售收入", "卖出礼物卡的现金和刷卡实际收款，全部算作店铺收入，不参与员工分成。"],
  ["礼物卡核销支出", "客人使用礼物卡支付的大费 + 礼物卡小费，全部算作店铺支出。"],
  [
    "今日流水",
    "折后大费业绩 + 礼物卡销售收入 − 礼物卡核销支出。在经营分析的每日小计中显示，不包含小费。",
  ],
  ["总流水", "当前筛选范围内的折后大费业绩 + 礼物卡销售收入 − 礼物卡核销支出，不包含小费。"],
  [
    "店铺收入",
    "营业额 + 现金小费 + 刷卡小费 − 员工总收入。礼卡服务金额已从营业额扣除，不再重复扣款。",
  ],
  ["店长总收入", "店长作为工人亲自记工所得的大费工资 + 全部小费。"],
  ["经理总收入", "所有经理作为工人亲自记工所得的大费工资与全部小费合计。"],
  ["礼物卡收入", "礼物卡销售收入 − 礼物卡核销支出。"],
  [
    "信用卡手续费",
    "未高亮记工的刷卡大费与刷卡小费合计 × 2.5% + 含任意刷卡付款的高亮记工数量 × $3。礼物卡付款和卖卡刷卡不计入。",
  ],
  ["总收入", "店铺收入 + 店长总收入 + 经理总收入 − 信用卡手续费。"],
  ["大费工资", "每个项目或额外项目金额 × 该项最终提成比例，逐项按美分四舍五入后相加。"],
  ["员工总收入", "大费工资 + 小费总额。"],
  ["员工手中现金", "现金大费 + 现金小费。"],
  [
    "当日应交 / 应补",
    "员工手中现金 − 分配到现金部分的工资。正数表示员工应交店里，负数表示店里应补员工。",
  ],
  [
    "老板尚欠",
    "累计员工总收入 − 员工已通过现金保留获得的工资 − 工资结算账本净支付。最低显示为 0；多付部分单独显示。",
  ],
] as const;

export default function HelpPage() {
  return (
    <main className="help-shell">
      <header className="help-hero">
        <div>
          <h1>使用帮助</h1>
        </div>
        <a className="primary-action help-back" href={appHref("/")}>
          返回今日记工
        </a>
      </header>

      <HelpTopics />
      <section className="help-grid">
        <details className="help-card" id="help-work" open>
          <summary>
            <h2>当天记工</h2>
          </summary>
          <dl className="help-facts">
            <div>
              <dt>快速记工</dt>
              <dd>在员工行选择模式、时间、项目和时长。点选时长即保存为待结账。</dd>
            </div>
            <div>
              <dt>补录收款</dt>
              <dd>打开记工卡填写实收。小费留空按零处理。礼物卡可填四位序列号或用户名。</dd>
            </div>
            <div>
              <dt>占位和排工</dt>
              <dd>占位只保存时间。高亮记工默认算排工；标为「不算排工」后移到右侧，仍计入财务。</dd>
            </div>
          </dl>
        </details>
        <details className="help-card" id="help-ranking">
          <summary>
            <h2>每日开门排位</h2>
          </summary>
          <dl className="help-facts">
            <div>
              <dt>设置轮转</dt>
              <dd>在店铺设置选择规则。使用全职／兼职轮转前，在成员管理设置用工类型。</dd>
            </div>
            <div>
              <dt>每周排工</dt>
              <dd>勾选出勤。全职行的手柄支持拖动和上下方向键，顺序包含当天休息者。</dd>
            </div>
            <div>
              <dt>应用到看板</dt>
              <dd>
                保存后点击生成顺序。按钮旁的问号可核对个人名次依据。看板手动调序仅影响所选日期。
              </dd>
            </div>
          </dl>
        </details>
        <details className="help-card" id="help-board">
          <summary>
            <h2>工作状态与今日表格</h2>
          </summary>
          <dl className="help-facts">
            <div>
              <dt>员工状态</dt>
              <dd>绿为空闲，黄为正在上工，灰为下班或正常日结。红色提醒实收差额或待结现金。</dd>
            </div>
            <div>
              <dt>记工金额</dt>
              <dd>
                主数字为折前大费。刷卡金额加框，现金直接显示，礼卡带文字。红色叹号表示实收大费不符。
              </dd>
            </div>
            <div>
              <dt>隐藏员工</dt>
              <dd>只影响看板。有实际记工时保留当天班次和记录。员工查看历史仅显示本人。</dd>
            </div>
            <div>
              <dt>礼物卡销售</dt>
              <dd>四位数字识别为序列号，其他值识别为用户名。销售与使用记录可在财务台账核对。</dd>
            </div>
          </dl>
        </details>
        <details className="help-card" id="help-closing">
          <summary>
            <h2>日结与现金</h2>
          </summary>
          <dl className="help-facts">
            <div>
              <dt>核对后日结</dt>
              <dd>
                店主和经理可在看板日结。待付款等异常在财务日结核对，强制日结时按提示确认并填写所需原因。
              </dd>
            </div>
            <div>
              <dt>现金结清</dt>
              <dd>
                在日结员工表逐人或批量结清。取消日结会保留结清状态；改动相关记工后需重新核对。
              </dd>
            </div>
            <div>
              <dt>个人日结</dt>
              <dd>
                从员工行查看已确认收入、收款来源和逐笔记工。店主和经理可在全店日结前发送个人短信。
              </dd>
            </div>
          </dl>
        </details>
        <details className="help-card" id="help-payroll">
          <summary>
            <h2>工资结算</h2>
          </summary>
          <ul>
            <li>工资支付使用独立账本，不会改写原始记工。</li>
            <li>可记录部分支付、负调整和备注。</li>
            <li>店主本人参与服务时会显示经营核算收入，但不会形成“老板欠自己”的工资。</li>
            <li>删除工资账本记录属于软删除，可在管理权限下恢复并留有审计。</li>
          </ul>
        </details>
        <details className="help-card" id="help-expenses">
          <summary>
            <h2>支出与周期费用</h2>
          </summary>
          <dl className="help-facts">
            <div>
              <dt>按月核对</dt>
              <dd>选月份查看一次性支出和固定支出。周期费用按当月覆盖天数分摊。</dd>
            </div>
            <div>
              <dt>查看各期</dt>
              <dd>
                在项目里填写或修改整期金额。常用金额按指定周期起点生效，未录入的周期单独标记。
              </dd>
            </div>
          </dl>
        </details>
      </section>

      <details className="help-card help-money" id="help-money">
        <summary>
          <h2>金额口径</h2>
        </summary>
        <p>服务器按美分记账。工资结算保留美分。</p>
        <dl className="help-definition-list">
          {moneyRows.map(([name, description]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
      </details>

      <section className="help-grid">
        <details className="help-card" id="help-members">
          <summary>
            <h2>创建员工与注册关联</h2>
          </summary>
          <ul>
            <li>
              店长或经理在“店铺设置 →
              成员管理”从名册选择已有员工，进入档案修改资料、工资提成、日结短信或账号状态。新增员工可先建档，再关联注册账号。
            </li>
            <li>未注册账号的成员会显示“等待注册”。</li>
            <li>
              员工以后注册账号时，把“名”填写成店里已有的员工名字，再用 6
              位店铺代码加入，系统会自动关联原来的记工、提成和财务历史。
            </li>
            <li>自动关联比较的是账号注册资料中的名字，不能靠在加入表单里输入别人的名字冒领。</li>
          </ul>
        </details>
        <details className="help-card" id="help-catalog">
          <summary>
            <h2>项目、折扣与提成</h2>
          </summary>
          <dl className="help-facts">
            <div>
              <dt>项目目录</dt>
              <dd>按主要项目、额外项目和折扣维护。快速记工默认使用首个启用的主要项目。</dd>
            </div>
            <div>
              <dt>提成优先级</dt>
              <dd>
                员工项目专属比例 → 员工默认比例 → 项目默认比例 →
                全店默认比例。已日结和历史记工保留原快照。
              </dd>
            </div>
            <div>
              <dt>折扣</dt>
              <dd>由店铺承担，员工大费工资按折前金额计算。</dd>
            </div>
          </dl>
        </details>
        <details className="help-card" id="help-topic-1">
          <summary>
            <h2>跑客记录</h2>
          </summary>
          <p>在记工页记录客人数、时间和备注。经营分析按营业日显示跑客人数。</p>
        </details>
        <details className="help-card" id="help-topic-2">
          <summary>
            <h2>AI 助手</h2>
          </summary>
          <p>
            店铺助手支持文字和最长 60
            秒的语音输入。说话停顿时，识别出的文字会陆续追加到输入框，发送前可编辑。记工、财务和助手页面共享当前店铺的聊天。明确的日常记工和排班可直接保存，结算、删除和权限变更先确认。
          </p>
        </details>
        {showWorkBot && (
          <details className="help-card" id="help-topic-3">
            <summary>
              <h2>微信群记工</h2>
            </summary>
            <p>
              群里必须先艾特“记工助手”，再发送“绑定店铺 123456”“绑定 张三”“大力 90”或“下工 80 20
              现金（或卡）”。店长和经理需先在“店铺设置 →
              记工机器人”把“大力”等黑话对应到真实项目和默认时长；显式写出的分钟数只能选择该项目已有价格档。已绑定群员也可用“Jessie
              脚 30”为唯一匹配的在职 Jessie 上工，Jessie
              无需预先绑定微信。第一个下工金额是大费，第二个是小费；信息缺失或说法不明确时机器人不会写账。错账、混合付款、礼物卡和历史修改仍在网页处理。
            </p>
          </details>
        )}
        <details className="help-card" id="help-topic-4">
          <summary>
            <h2>角色权限</h2>
          </summary>
          <p>
            店主和经理管理项目、成员、全店日结与结算；经理不能转移店主或删除店铺。员工能查看和协助修改当天全员记工，但今日页的全店汇总会隐藏；过去营业日、历史财务和个人日结都只看自己，也不能执行或取消全店日结。
          </p>
        </details>
        <details className="help-card" id="help-topic-5">
          <summary>
            <h2>遇到冲突或错误</h2>
          </summary>
          <p>
            “记录刚被别人修改”表示系统阻止了旧页面覆盖新数据，请重新加载后核对。“营业日已日结”需要管理者先取消日结。若页面持续失败，请把错误旁的请求编号交给维护人员。
          </p>
        </details>
      </section>
    </main>
  );
}
