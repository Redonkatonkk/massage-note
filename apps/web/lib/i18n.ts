import { LOCALE_COOKIE, type AppLocale } from "./locale";

export { isAppLocale, LOCALE_COOKIE, type AppLocale } from "./locale";
export const LOCALE_STORAGE_KEY = LOCALE_COOKIE;

const ENGLISH_TRANSLATIONS: Record<string, string> = {
  员工状态: "Employee status",
  隐藏员工: "Hide employees",
  现金结清: "Settle cash",
  查看各期: "View periods",
  "已日结 · 仅可隐藏或恢复员工": "Closed · Hide or restore employees only",
  "已日结 · 只读": "Closed · Read-only",
  对排工的影响: "Effect on dispatch",
  保存后已结账: "Saves as paid",
  保存后待结账: "Saves as pending payment",
  "百分比按大费与加项合计计算。": "Percentage applies to service fees plus add-ons.",
  "使用 6 位店铺代码": "Use a 6-digit store code",
  "有未提交的编辑时，请保留原页面，联网后再保存。":
    "Keep the original page open and save your edits when you reconnect.",
  "日结前可逐人发送。": "Send individual statements before closing.",
  "服务器按美分记账。工资结算保留美分。":
    "The server records amounts in cents. Payroll shows exact cents.",
  "在员工行选择模式、时间、项目和时长。点选时长即保存为待结账。":
    "Choose a mode, time, service, and duration in the employee row. Selecting a duration saves the service as pending payment.",
  补录收款: "Record payment",
  "打开记工卡填写实收。小费留空按零处理。礼物卡可填四位序列号或用户名。":
    "Open the record to enter payment. Blank tips count as zero. For a gift card, enter a four-digit serial number or a username.",
  占位和排工: "Placeholders and rotation",
  "占位只保存时间。高亮记工默认算排工；标为「不算排工」后移到右侧，仍计入财务。":
    "A placeholder saves the time only. Highlighted records count toward rotation by default. Excluded records move to the right and still count toward financial totals.",
  设置轮转: "Set up rotation",
  "在店铺设置选择规则。使用全职／兼职轮转前，在成员管理设置用工类型。":
    "Choose a rule in Store settings. For full-time and part-time rotation, set employment types in Members first.",
  "勾选出勤。全职行的手柄支持拖动和上下方向键，顺序包含当天休息者。":
    "Check attendance. Drag the full-time row handles or use the up and down arrow keys. Include staff who are off that day.",
  应用到看板: "Apply to the board",
  "保存后点击生成顺序。按钮旁的问号可核对个人名次依据。看板手动调序仅影响所选日期。":
    "Save, then generate the order. Open the question mark beside the button to see why each employee ranked where they did. Manual board reordering applies to the selected day.",
  "绿为空闲，黄为正在上工，灰为下班或正常日结。红色提醒实收差额或待结现金。":
    "Green means available, yellow means in service, and gray means off duty or closed normally. Red flags a payment mismatch or unsettled cash.",
  记工金额: "Work record amounts",
  "主数字为折前大费。刷卡金额加框，现金直接显示，礼卡带文字。红色叹号表示实收大费不符。":
    "The main figure is the service fee before discounts. Card amounts have an outline, cash is plain, and gift cards have a label. A red exclamation mark flags a service-payment mismatch.",
  "只影响看板。有实际记工时保留当天班次和记录。员工查看历史仅显示本人。":
    "Hiding changes the board. Shifts and records are kept when the employee has service records. Employees can view their own history.",
  "四位数字识别为序列号，其他值识别为用户名。销售与使用记录可在财务台账核对。":
    "Four digits are treated as a serial number. Other entries are usernames. View sales and redemptions in the finance ledger.",
  核对后日结: "Review and close",
  "店主和经理可在看板日结。待付款等异常在财务日结核对，强制日结时按提示确认并填写所需原因。":
    "Owners and managers can close the day from the board. Review pending payments and other exceptions in Finance, then follow the prompts if a forced close requires confirmation or a reason.",
  "在日结员工表逐人或批量结清。取消日结会保留结清状态；改动相关记工后需重新核对。":
    "Settle cash individually or in bulk from the employee closing table. Reopening a day preserves settlement status. Check again after editing related records.",
  "从员工行查看已确认收入、收款来源和逐笔记工。店主和经理可在全店日结前发送个人短信。":
    "Open the employee row to see confirmed earnings, payment sources, and individual records. Owners and managers can text a statement before closing the store day.",
  按月核对: "Review by month",
  "选月份查看一次性支出和固定支出。周期费用按当月覆盖天数分摊。":
    "Select a month to see one-time and recurring expenses. Recurring costs are prorated by the days that fall in that month.",
  "在项目里填写或修改整期金额。常用金额按指定周期起点生效，未录入的周期单独标记。":
    "Enter or edit the full amount for a period. The usual amount takes effect from the chosen period start. Missing periods are flagged.",
  "按主要项目、额外项目和折扣维护。快速记工默认使用首个启用的主要项目。":
    "Manage services, add-ons, and discounts by category. Quick entry defaults to the first enabled service.",
  提成优先级: "Commission priority",
  "员工项目专属比例 → 员工默认比例 → 项目默认比例 → 全店默认比例。已日结和历史记工保留原快照。":
    "Employee rate for the item → employee default → item default → store default. Closed and historical records keep their saved rates.",
  "员工项目专属比例 → 员工默认比例 → 项目默认比例 → 全店默认比例。":
    "Employee rate for the item → employee default → item default → store default.",
  "保存员工提成后会重算未日结的当前营业日。已日结和历史记工保留原快照。":
    "Saving employee commission recalculates the current open day. Closed and historical records keep their saved rates.",
  "由店铺承担，员工大费工资按折前金额计算。":
    "The store covers discounts. Service wages use the pre-discount amount.",
  "历史记录保留售出时的折扣规则。":
    "Past sales keep the discount rule in effect at the time of sale.",
  "在记工页记录客人数、时间和备注。经营分析按营业日显示跑客人数。":
    "Enter the customer count, time, and note on the board. Analytics shows lost customers by business day.",
  "新客或老客可以不选，每次新记工默认不选，再点已选项可取消。快速记工在项目右侧选择，转入详细记工会保留；详情在使用礼物卡付款右侧修改，小卡在项目与时间之间显示标志。":
    "New or Returning is optional and starts unselected for each new record; click the selected choice again to clear it. Select beside the service in quick entry; detailed entry inherits the choice. Edit beside Use gift card; the board badge appears between service and time.",
  客人类型: "Customer type",
  新客: "New",
  老客: "Returning",
  未标记: "Unmarked",
  新老客占比: "Customer mix",
  客人性别: "Customer gender",
  男客: "Male",
  女客: "Female",
  男女客占比: "Customer gender mix",
  "客人性别（选填）": "Customer gender (optional)",
  "客人类型（选填）": "Customer type (optional)",
  暂无记工: "No work records",
  记工机器人: "Work bot",
  "微信群 · 智能记工": "WeChat groups · Smart work log",
  让机器人听懂店里的话: "Help the bot understand your team",
  "写下大家常用的说法，机器人会结合店铺项目理解群消息。":
    "Describe the terms your team uses. The bot uses your service catalog to understand group messages.",
  等待绑定微信群: "Waiting for a WeChat group",
  店铺专属说明: "Store instructions",
  记工黑话: "Team terminology",
  自然语言: "Natural language",
  "像教新同事一样，描述黑话、简称和记工习惯。保存后，机器人会在处理下一条消息时读取这些说明。":
    "Explain team terminology, abbreviations, and work log habits as you would to a new colleague. The bot reads saved instructions when processing the next message.",
  "店里怎么说，就在这里怎么写": "Describe how your team talks",
  "例如：": "For example:",
  "大家说“大力”或 deep 时，通常指深层组织按摩。":
    "When the team says “大力” or “deep”, they usually mean deep tissue massage.",
  "“脚”是足疗，“加石头”是添加热石项目。": "“脚” means foot massage; “加石头” means add hot stones.",
  "“评论”指评论折扣；没有提到时不要自动添加。":
    "“评论” means the review discount; do not add it unless mentioned.",
  "如果说法不明确，先请员工补充信息。":
    "If a message is unclear, ask the employee for more information first.",
  说明已保存: "Instructions saved",
  "说明会与项目、员工、折扣和加项一起提供给机器人":
    "The bot receives these instructions along with services, employees, discounts, and add-ons",
  保存说明: "Save instructions",
  机器人可用的项目: "Services available to the bot",
  "名称、价格和可用时长以项目设置为准。说明里的项目应能在这里找到。":
    "Names, prices, and available durations follow service settings. Services mentioned in your instructions should appear here.",
  "请先在项目设置中添加服务项目。": "Add services in service settings first.",
  连接与成员: "Connections and members",
  微信群绑定: "Linked WeChat groups",
  在群里发送: "Send",
  "绑定店铺 6位店铺代码": "绑定店铺 <6-digit store code>",
  "，然后让员工发送": " in the group, then ask employees to send",
  "绑定 员工姓名": "绑定 <employee name>",
  "。核对下方微信身份后开启数据访问：店主和经理可查全店，员工只能查自己的历史财务。查询结果会回复到本群；未核实身份仅可操作当日记工。":
    ". Verify each WeChat identity below before enabling data access. Owners and managers can query the whole store; employees can query only their own financial history. Results are sent to this group. Unverified identities can only manage same-day work records.",
  "还没有绑定的微信群。完成绑定后，可在这里管理群和员工。":
    "No WeChat groups are linked yet. Link a group to manage its members here.",
  微信群: "WeChat group",
  "机器人：": "Bot: ",
  "· 更新于": "· Updated",
  正在记工: "Recording work",
  关闭数据访问: "Disable data access",
  核实身份并开启数据访问: "Verify identity and enable data access",
  请先完成当前记工再解除绑定: "Finish the current work record before unlinking",
  解除员工绑定: "Unlink employee",
  解除: "Unlink",
  "群内还没有员工绑定。": "No employees are linked in this group yet.",
  "解除后，群员需要重新绑定店铺。": "Group members must link the store again after unlinking.",
  "确认解除这个群的店铺绑定吗？群员需要重新执行绑定店铺。":
    "Unlink this group from the store? Group members will need to link the store again.",
  解除群绑定: "Unlink group",
  最近动态: "Recent activity",
  机器人操作: "Bot activity",
  绑定店铺: "Link store",
  绑定员工: "Link employee",
  上工: "Start work",
  下工: "Finish work",
  调整记工: "Adjust work record",
  查询账目: "Query records",
  管理记工: "Manage work records",
  多人操作: "Batch operation",
  机器人消息: "Bot message",
  处理异常: "Processing error",
  查看回复: "View reply",
  原消息: "Original message",
  机器人回复: "Bot reply",
  "结果：": "Result: ",
  "还没有机器人操作。群里的记工消息会显示在这里。":
    "No bot activity yet. Work log messages from the group will appear here.",
  "折后大费业绩 − 礼物卡大费 + 卖卡实收，不含小费。卖卡时计入，用卡服务金额不重复计入；服务业绩与员工工资正常计算。":
    "Service performance after discounts − gift-card service payments + gift card receipts, excluding tips. Count receipts when the card is sold and exclude redeemed service amounts; service performance and employee wages are calculated normally.",
  发送详情: "Delivery details",
  工资与记工明细: "Pay and work details",
  实付工资: "Pay disbursed",
  "还没有工资结算记录。": "No payroll settlements yet.",
  查看完整原始数据: "View complete raw data",
  详细变更见原始数据: "See the raw data for full changes",
  记录编号: "Record ID",
  请求编号: "Request ID",
  未设置: "Not set",
  完整名称: "Full name",
  申请姓名: "Requested name",
  是: "Yes",
  否: "No",
  全职或兼职: "Employment type",
  默认图片语言: "Default image language",
  自动折扣门槛: "Automatic discount threshold",
  礼物卡折扣门槛: "Gift card discount threshold",
  礼物卡折扣比例: "Gift card discount rate",
  金额组成明细: "Amount breakdown",
  接收日结短信: "Receive daily closing texts",
  短信接收号码: "Text recipient phone",
  店铺默认提成: "Store default commission",
  自动折扣金额: "Automatic discount amount",
  所选员工收入: "Selected employee earnings",
  "混合付款 · 仅计现金": "Mixed payment · cash portion only",
  "混合付款 · 仅计刷卡＋礼物卡": "Mixed payment · card and gift card portion only",
  重置修改: "Reset changes",
  团队名册: "Team directory",
  "选择一位员工，集中管理资料、提成与日结设置。":
    "Select an employee to manage their profile, commission, and closing settings.",
  员工详情: "Employee details",
  返回员工列表: "Back to employees",
  员工档案: "Employee profile",
  员工设置: "Employee settings",
  资料与工资: "Profile and pay",
  账号与状态: "Account and status",
  "此成员已不在当前名单中，请重新选择。":
    "This member is no longer in the directory. Select another employee.",
  团队管理: "Team management",
  "从员工列表选择已有成员，再查看和更改详细设置。":
    "Choose an existing member from the directory to view and update their settings.",
  "01 · 选择员工": "01 · Select",
  "02 · 调整设置": "02 · Edit settings",
  "03 · 保存修改": "03 · Save changes",
  关联账号: "Linked account",
  注册号码: "Registered phone",
  "员工以后用相同注册名字加入本店，会自动关联已有记工和提成。":
    "Joining with the same registered first name links their existing work and commission.",
  "维护门店资料、营业规则和发送设备。":
    "Manage store details, operating rules, and delivery devices.",
  "从员工名册进入档案，统一管理权限、工资和日结。":
    "Open an employee profile to manage access, pay, and daily closing.",
  "维护服务价格、加项与折扣，历史账目保留原有快照。":
    "Manage services, add-ons, and discounts. Historical records retain their original snapshots.",
  "设置群内用语，核对绑定身份与机器人操作。":
    "Define team terminology and review linked identities and bot activity.",
  "核对删除原因，按需恢复记工与礼物卡销售。":
    "Review deletion reasons and restore work records or gift card sales when needed.",
  "按时间、成员和操作查找店铺的变更记录。": "Find store changes by time, member, and action.",
  "按月查看收入、月度对比与员工小计。":
    "Review monthly income, comparisons, and employee subtotals.",
  "按日期核对收入、收款构成与员工小计。":
    "Review income, payment breakdowns, and employee subtotals by date.",
  "查看营业趋势、服务时段与每周客流分布。":
    "Explore business trends, service hours, and weekly customer activity.",
  "按月核对固定支出、周期预算与实际账单。":
    "Review fixed costs, recurring budgets, and actual bills by month.",
  "逐项核对记工与员工现金，再完成营业日日结。":
    "Review work records and employee cash, then close the business day.",
  "从销售到核销，追踪每张礼物卡的完整记录。": "Track each gift card from sale to redemption.",
  "选择员工与日期范围，核对工资后记录支付。":
    "Select an employee and date range, review pay, and record payment.",
  "查看自己的当日收入、现金与服务明细。": "Review your daily income, cash, and service details.",
  "查看自己的工资结算与支付明细。": "Review your payroll settlements and payments.",
  "查看门店资料与当前营业规则。": "View store details and operating rules.",
  个人账号: "Personal account",
  返回工作台: "Back to workspace",
  帮助主题: "Help topics",
  金额口径: "Amount definitions",
  成员与账号: "Members and accounts",
  门店记工与财务: "Work records and finances",
  "每一笔服务，": "Every service.",
  "每一天的账。": "Every day, accounted for.",
  "维护热石等服务加项的金额、时长与默认提成。":
    "Manage amounts, duration, and commission for service add-ons such as hot stones.",
  "按分类维护服务。调整项目顺序后，今日记工与详情选择框会同步采用新顺序。":
    "Manage services by category. Work logs and selection lists follow the updated service order.",
  "按住项目名称左侧的手柄，上下拖动可调整同类项目的顺序。今日记工与详情选择框会同步采用新顺序。":
    "Hold the handle to the left of an item name and drag it up or down within its category. Work logs and selection lists follow the updated order.",
  "店长或经理在“店铺设置 → 成员管理”从名册选择已有员工，进入档案修改资料、工资提成、日结短信或账号状态。新增员工可先建档，再关联注册账号。":
    "In Store settings → Members, select an existing employee to edit their profile, pay, commission, closing texts, or account status. New employees can start with a profile and link an account later.",
  团队与权限: "Team and permissions",
  "先找到成员，再调整资料、提成与日结设置。":
    "Find a member, then update their profile, commission, and daily closing settings.",
  新增员工: "Add employee",
  团队概况: "Team overview",
  在职成员: "Active members",
  成员状态: "Member status",
  搜索成员姓名或手机号: "Search members by name or phone",
  搜索姓名或手机号: "Search name or phone",
  筛选成员角色: "Filter member roles",
  全部角色: "All roles",
  重置筛选: "Reset filters",
  核对账号后批准加入: "Verify the account before approving",
  账号姓名: "Account name",
  处理申请: "Review request",
  角色与记工: "Role and work log",
  工资与提成: "Pay and commission",
  日结短信: "Closing texts",
  "沿用项目/店铺提成": "Use service/store rates",
  默认提成: "Default commission",
  每日结清: "Daily settlement",
  按工资周期结算: "Pay on payroll cycle",
  缺少接收号码: "Recipient number missing",
  可在编辑中开启: "Enable in member settings",
  项目提成: "Service rates",
  还没有成员: "No members yet",
  没有符合条件的成员: "No matching members",
  "添加员工后即可开始记工，账号可以稍后注册关联。":
    "Add an employee to start recording work. Their account can be linked later.",
  "试试其他姓名、手机号或筛选条件。": "Try another name, phone number, or filter.",
  查看全部成员: "View all members",
  当前显示: "Showing",
  "停用成员的历史记工与财务记录会保留。":
    "Inactive members retain their work and financial history.",
  "有未保存的修改，确认放弃吗？": "Discard your unsaved changes?",
  有未保存的修改: "Unsaved changes",
  资料未修改: "No changes",
  "员工已创建，可以开始记工。": "Employee created. You can start recording work.",
  "成员资料已保存，今日记工小结已同步。":
    "Member settings saved. Today's work summaries are updated.",
  "成员资料已保存。": "Member settings saved.",
  "项目提成已保存。": "Service commission saved.",
  "成员已恢复，可以继续记工。": "Member restored. Work can be recorded again.",
  "成员已停用，历史记录已保留。": "Member deactivated. Their history is retained.",
  "已批准加入申请。": "Join request approved.",
  "已拒绝加入申请。": "Join request declined.",
  编辑成员: "Edit member",
  停用成员: "Deactivate member",
  处理加入申请: "Review join request",
  "只需名字即可建档。员工以后用相同注册名字加入本店，会自动关联已有记工和提成。":
    "Only a name is needed. Joining with the same registered first name automatically links existing work and commission.",
  员工资料: "Employee profile",
  "新员工默认拥有员工权限并参与记工，可在建档后调整。":
    "New employees can record work by default. Adjust their permissions after creation.",
  工资设置: "Pay settings",
  "开启后，全部工资和小费当天用现金结清，已当场给的小费除外。":
    "Pay all wages and tips in cash each day, excluding tips already received directly.",
  "资料已更新，当前输入已保留。请载入最新资料后重新核对。":
    "Member settings changed. Your input is retained. Load the latest settings and review before saving.",
  载入最新资料: "Load latest settings",
  资料与权限: "Profile and permissions",
  "开启后可加入每日员工表格并记录服务。":
    "Allow this member to join the daily board and record services.",
  "店主身份通过店铺设置中的转移流程修改。":
    "Transfer ownership in Store settings to change the owner.",
  "经理可以管理成员、项目与店铺财务，请谨慎授予。":
    "Managers can manage members, services, and finances. Assign this role carefully.",
  留空则沿用项目或店铺提成: "Leave blank to use service or store rates",
  "发放全部大费工资与刷卡/礼物卡小费；现金小费由员工直接收取。":
    "Pay all service-fee wages and card/gift-card tips. Employees keep cash tips directly.",
  "日结时发送个人小结，需要有效的接收号码。":
    "Send a personal summary at daily closing. A valid recipient number is required.",
  "填写 10 位美国号码，无需 +1；留空则使用注册号码。":
    "Enter a 10-digit US number without +1. Leave blank to use the registered number.",
  "项目专属提成优先于员工、项目和店铺默认提成。只影响未日结的当前营业日。":
    "Service-specific rates override employee, service, and store defaults. Only the current open business day is recalculated.",
  "正在读取提成规则…": "Loading commission rules…",
  重新读取: "Reload",
  "资料已更新，请重新读取提成规则后核对。":
    "Member settings changed. Reload and review the commission rules.",
  设置项目规则: "Set service rate",
  "项目专属提成（%）": "Service-specific commission (%)",
  留空则清除该项目规则: "Leave blank to remove this service rate",
  生效中的项目规则: "Active service rates",
  清除项目规则: "Remove service rate",
  "恢复后可以重新加入每日表格，原有提成与历史记录继续保留。":
    "Restored members can rejoin the daily board. Existing rates and history are retained.",
  "停用后不能再登录本店或参与记工，历史记工与财务记录仍保留，可随时恢复。":
    "Deactivated members lose access to this store and cannot record work. Their work and financial history is retained and they can be restored.",
  "资料已更新，请关闭后重新打开并核对。":
    "Member settings changed. Close and reopen to review the latest settings.",
  恢复资料: "Restore profile",
  停用原因: "Reason for deactivation",
  离职或停用原因: "Reason for leaving or deactivation",
  确认停用: "Confirm deactivation",
  "批准后将拥有员工权限并参与记工，请先核对申请人身份。":
    "Approval grants employee access and allows recording work. Verify the applicant first.",
  "申请已被处理，请关闭后查看最新名单。":
    "This request has been reviewed. Close to view the updated list.",
  处理方式: "Decision",
  拒绝申请: "Decline request",
  "拒绝备注（选填）": "Decline note (optional)",
  批准加入: "Approve request",
  确认拒绝: "Confirm decline",
  "请填写不超过 80 个字符的员工名字。": "Enter an employee name of up to 80 characters.",
  "参与记工的成员必须设置全职或兼职。": "Set every service provider as full-time or part-time.",
  "提成比例必须是 0 到 100 之间的数字，最多两位小数。":
    "Commission must be between 0 and 100 with at most two decimal places.",
  支出与周期费用: "Expenses and recurring costs",
  "在财务的“支出”选择月份；顶部依次显示本月总支出、每月固定支出、本月平均每日支出和本月一次性支出。固定支出包括水电、季度及每几天一次的全部周期分摊，日均除以整月自然日天数。":
    "Choose a month in Finance → Expenses. The four totals show monthly expenses, recurring costs, average daily expense and one-time expenses. Recurring costs include utilities, quarterly bills and day-based schedules; the daily average uses every calendar day in the month.",
  "一次性支出在上、固定支出在下，每个项目只有一个入口。周期项目先显示本月分摊合计，点“查看各期”填写或修改完整周期金额。常用金额每期自动沿用；修改常用金额需选择后续周期起点，修改当期金额只影响该完整周期。":
    "One-time expenses appear first, followed by recurring costs, with one entry per item. View periods to record or edit a full-period amount. Each period uses the usual amount; changes to that usual amount take effect at a chosen later period boundary. Editing one period affects only that full period.",
  "“项目详情”中可编辑备注、查看规则历史、停止或重新开始。未覆盖所选月份的周期项目及已删除项目收在底部折叠列表；删除可恢复，其他月份的一次性支出通过月份选择查看。":
    "Item details contain notes, rule history, Stop and Resume. Recurring items outside the selected month and deleted items are collapsed below. Deleted items can be restored; choose another month to see its one-time expenses.",
  "旧预算费用从升级时店铺当地本月起的首个合法周期自动沿用原金额，此前已填账单保留、未填周期显示“未录入”且不计总额。部分缺失时只合计已录入金额并提示期数；真实零显示金额。撤销当期修改后，按常用金额生效日期恢复常用金额或未录入，跨月周期不拆分切换。":
    "Former budget rules begin using their usual amount at the first valid period boundary on or after the store-local upgrade month starts. Earlier recorded bills remain; unrecorded periods are excluded. Partial totals show the number of missing periods, while true zero amounts remain visible. Clearing a period change restores its usual amount or unrecorded state according to the effective date, keeping crossing periods whole.",
  "今日页总收入为店铺收入、店长收入和经理收入之和，按记工及礼物卡收支计算。支出页面独立统计，不从今日总收入中扣除。":
    "On the Today page, total income is store income plus owner and manager earnings, based on work records and gift card transactions. Expenses are tracked separately and are not deducted from this total.",
  支出: "Expenses",
  店铺支出: "Store expense",
  新增店铺支出: "Create store expense",
  修改店铺支出: "Update store expense",
  变更支出周期规则: "Change expense schedule",
  停止周期支出: "Stop recurring expense",
  填写实际支出账单: "Record actual expense bill",
  撤销支出账单覆盖: "Clear actual expense override",
  删除店铺支出: "Delete store expense",
  恢复店铺支出: "Restore store expense",
  周期费用请修改单期金额或新增生效规则:
    "For recurring expenses, edit a period amount or add an effective rule.",
  "生效日期必须是最新规则之后的周期起点；历史单期请修改实际金额":
    "Choose a period boundary after the latest rule start. Correct historical periods using actual amounts.",
  重新开始日期不能早于停止日期: "The restart date cannot precede the stop date.",
  "生效日期之后已有单期账单，请先撤销对应覆盖金额再修改规则":
    "Clear actual bills on or after the effective date before changing the rule.",
  停止日期必须是仍有效的最新规则的周期起点:
    "Choose a period boundary of the latest active rule as the stop date.",
  "停止日期之后已有账单，请先撤销对应覆盖金额":
    "Clear actual bills on or after the stop date first.",
  没有找到该支出的有效周期: "No valid period was found for this expense.",
  一次性支出没有周期规则: "One-time expenses have no recurring rules.",
  月周期必须从自然月第一天开始: "Monthly periods must start on the first day of a calendar month.",
  "是否每日结清（选填）": "Settle wages daily (optional)",
  "选择是：个人日结发放全部大费工资与刷卡/礼物卡小费，现金小费由员工直接收取。":
    "Yes pays all service wages and card/gift card tips at daily closing. Employees receive cash tips directly.",
  当天工资已全部结清: "Daily wages fully settled",
  展开子菜单: "Expand submenu",
  收起子菜单: "Collapse submenu",
  经营分析: "Business analytics",
  "Massage note 首页": "Massage note home",
  店铺工作台: "WORKSPACE",
  "每一笔，都有条理。": "Every detail, in balance.",
  经营概览: "Business overview",
  当前查看的营业日: "Selected business day",
  员工记工: "Staff work log",
  位员工: "staff",
  "把日常，打理得更从容。": "A calmer way to run your day.",
  从记工到日结: "From work log to daily closing",
  服务与小费: "Services & tips",
  清晰收款: "Track payments",
  现金与刷卡: "Cash & card",
  轻松日结: "Close with ease",
  工资与结算: "Pay & settlement",
  未登记销售: "Sale not registered",
  老卡使用记录: "Legacy card usage",
  "还没有售出或使用过的礼物卡。第一张销售卡会从序列号 1001 开始。":
    "No gift cards have been sold or used. The first sale serial number will be 1001.",
  "保存后立即生效，可随时通过营业日日历查看明天的排工。未来日期按最新模板更新名单；开启每日开门排位时按最新出勤顺序重算，但手动上移、下移后的顺序会保留，直到重新生成。今天已安排的人员和手动调整保持不变。":
    "Changes take effect immediately. Use the business-date calendar to view tomorrow at any time. Future rosters follow the latest template. When opening rotation is enabled, the order follows the latest attendance history, but manual moves are preserved until you regenerate it. Today’s existing staff and manual changes are preserved.",
  "左右滑动查看整周。": "Swipe sideways to see the full week.",
  "请取消后重新打开，核对最新设置再保存。":
    "Cancel and reopen to review the latest settings before saving.",
  记工: "Work log",
  更多汇总: "More totals",
  更多操作: "More actions",
  选择今日上班员工: "Choose today's staff",
  每周排工: "Weekly schedule",
  固定每周名单: "Recurring weekly staff",
  "选择每周各天上班的员工。保存后从 ": "Choose which staff work each day. Changes start on ",
  " 起生效；每天首次打开时自动加入并按现有排工规则排序。":
    "; staff are added and ordered by the existing rotation rules the first time each day is opened.",
  保存每周排工: "Save weekly schedule",
  "目前没有在职的上班人员。": "There are no active service providers.",
  星期一: "Monday",
  星期二: "Tuesday",
  星期三: "Wednesday",
  星期四: "Thursday",
  星期五: "Friday",
  星期六: "Saturday",
  星期日: "Sunday",
  "按点击顺序排列，取消后重新选择会排到最后。":
    "Staff appear in click order. Deselecting and selecting again moves them to the end.",
  选择顺序: "Selection order",
  已选择: "Selected",
  "正在添加…": "Adding…",
  添加所选员工: "Add selected staff",
  "这个营业日已经日结，请先取消日结再保存。":
    "This business day is closed. Reopen it before saving.",
  服务日期: "Service date",
  项目与金额: "Service and price",
  请选择有效的开始时间: "Enter a valid start time",
  "开始和结束时间必须在同一天，请调整开始时间或项目时长":
    "Start and end must share the same date. Adjust the start time or service duration.",
  "结束时间不能早于开始时间，请调整开始时间或项目时长":
    "End time cannot be before start time. Adjust the start time or service duration.",
  说明: "Info",
  "营业额（折扣后）": "Revenue (after discounts)",
  "折后服务金额＋礼物卡销售实际收款": "Service revenue after discounts + gift card sales collected",
  "店铺收入＋店长收入＋经理收入－当日钱匣实付接手分成":
    "Store income + owner and manager earnings − handoff splits paid from the drawer that day",
  礼物卡总额: "Gift card total",
  周一: "Monday",
  周二: "Tuesday",
  周三: "Wednesday",
  周四: "Thursday",
  周五: "Friday",
  周六: "Saturday",
  周日: "Sunday",
  现金余额: "Cash balance",
  店内现金结算: "Store cash settlement",
  店内现金余额: "Store cash balance",
  自动优惠: "Automatic discounts",
  店铺资料: "Store profile",
  店主管理: "Ownership",
  店铺设置分类: "Store settings categories",
  返回设置: "Back to settings",
  钱箱结算未开启: "Cash settlement off",
  每日开门排位未开启: "Opening order off",
  自动优惠未开启: "Automatic discounts off",
  转移店主或删除店铺: "Transfer ownership or delete store",
  暂时无法刷新店铺设置: "Couldn’t refresh store settings",
  保存本组设置: "Save this section",
  仅店主和经理可以修改店铺设置: "Only owners and managers can edit store settings",
  工资与现金: "Payroll and cash",
  当场给员工: "Given directly",
  当天发现金: "Daily cash",
  周期发现金: "Payroll cash",
  周期支票: "Payroll check",
  工资发放规则: "Payroll payout rules",
  "大费按提成后的工资计算。刷卡含礼卡，支票随工资周期发放。":
    "Service wages use commissions. Card includes gift cards. Checks follow the payroll cycle.",
  现金发放: "Cash payout",
  开支票比例: "Percent by check",
  现金收款: "Cash receipts",
  刷卡收款: "Card receipts",
  当天日结: "Daily closing",
  随工资周期发: "Payroll cycle",
  结算示例: "Payout example",
  "大费工资 $100（现金、刷卡各 $50），现金小费 $10，刷卡小费 $20。":
    "$100 in service wages ($50 cash and $50 card), $10 cash tips and $20 card tips.",
  "保存店铺设置后应用这组规则。": "Save the store settings to apply these rules.",
  已保存规则的生效营业日: "Business date of saved rule",
  实际发放方式: "Payout method",
  待发现金: "Cash due",
  待开支票: "Check due",
  沿用原规则的待付款: "Due under current rule",
  今日应发现金: "Cash due today",
  当天待发现金: "Cash due today",
  小费当场已给: "Tips given directly",
  按原规则日结: "Daily cash under current rule",
  现金已日结: "Daily cash settled",
  取消交接: "Undo handoff",
  确认现金交接: "Confirm cash handoff",
  确认全部现金交接: "Confirm all cash handoffs",
  在现金交接更正: "Correct in cash handoff",
  店铺现金设置: "Store cash settings",
  登记现金变动: "Record cash adjustment",
  现金变动: "Cash adjustment",
  "现金变动金额（美元）": "Cash adjustment (USD)",
  "备注（可空）": "Note (optional)",
  "请输入非零现金金额，最多两位小数": "Enter a nonzero cash amount with up to two decimal places.",
  "保存中…": "Saving…",
  结算周期: "Settlement cycle",
  按周结: "Weekly",
  按月结: "Monthly",
  每周重置日: "Weekly reset day",
  每月重置日: "Monthly reset day",
  "重置为多少（美元）": "Reset amount (USD)",
  现金重置金额格式不正确: "Enter a valid cash reset amount with at most two decimal places.",
  "现金结算开关、周期、重置日和金额必须一起保存": "Save all cash settlement settings together.",
  "历史数据不足，请补充日结：": "Missing historical data; reopen and close these dates again: ",
  "重置日：": "Reset date: ",
  "重置金额＋重置日起的现金大费和卖卡现金实收－员工已结现金，现金小费不计入。":
    "Reset amount + cash receipts from services and gift-card sales since reset \u2212 settled employee cash. Cash tips are excluded.",
  "店内现金结算默认关闭。开启后，经营概览显示当前营业日和已日结日期的现金余额，计算方式为重置金额加上现金大费与卖卡现金实收，再减去员工已结现金。取消结清会加回金额，现金小费不计入。支持按周或按月在营业开始时重置，短月使用最后一天。":
    "Store cash settlement is off by default. When enabled, Business overview shows the cash balance for the current business day and closed dates. Add the reset amount and cash receipts from services and gift-card sales, then subtract settled employee cash. Undoing settlement adds the amount back. Cash tips are excluded. Weekly or monthly resets happen at business-day opening, using the last day of shorter months.",
  礼物卡销售实际收款: "Actual gift card sale receipts",
  "店铺收入＋店长收入＋经理收入": "Store income + owner income + manager income",
  员工操作: "Staff actions",
  登记已付工资: "Record paid wages",
  展开填写: "Open form",
  阶段总收入: "Period earnings",
  全部付款: "All payments",
  店铺总结算收入: "Total store settlement income",
  "选好日期，即可查看收入与结算。": "Choose dates to view income and settlements.",
  更多筛选: "More filters",
  已限定条件: "Filters selected",
  "员工、付款、金额、高亮": "Staff, payments, amounts, highlights",
  "当前结果：": "Results: ",
  查看构成: "Breakdown",
  "点击金额查看当天明细。": "Select an amount to see that day's details.",
  只看主要金额: "Key amounts only",
  显示全部列: "Show all columns",
  // Global navigation, state, and actions.
  今: "Today",
  今日: "Today",
  账: "Fin",
  财务: "Finance",
  店: "Store",
  店铺设置: "Store settings",
  排工与通知: "Dispatch and notifications",
  高亮记工默认不算排工: "Exclude highlighted records from rotation by default",
  "新增高亮记工或将记工标为高亮时，自动勾选「不算排工」。可在记工详情中取消。":
    "New highlights are automatically excluded from rotation. You can clear the exclusion in the record details.",
  优惠与现金结算: "Discounts and cash settlements",
  自动发送明日排工: "Send tomorrow’s dispatch automatically",
  "按店铺时区发送明日的员工顺序。": "Send tomorrow’s staff order in the store’s time zone.",
  "输入 10 位美国号码，系统自动加 +1。":
    "Enter a 10-digit U.S. number. We’ll add +1 automatically.",
  每日发送时间: "Daily send time",
  "发送时间必须使用 HH:mm 格式": "Use HH:mm for the send time.",
  请填写排工短信接收号码: "Enter a recipient number for dispatch texts.",
  排工短信设置无效: "Check the dispatch text settings.",
  最近处理: "Latest run",
  已跳过: "Skipped",
  排队发送: "Queued",
  "还没有发送记录。": "No sends yet.",
  "正在读取发送状态…": "Loading send status…",
  "暂时无法读取排工短信状态。": "Dispatch text status is temporarily unavailable.",
  "请在明日看板核对排工设置并生成顺序。":
    "Check dispatch settings and generate the order on tomorrow’s board.",
  "已超过店铺当地午夜。": "The store’s local midnight has passed.",
  "发送设置已变更。": "The delivery settings changed.",
  "排工名单超出短信长度限制。": "The dispatch roster exceeds the text length limit.",
  "请在接收手机上核对。": "Check the recipient’s phone.",
  "Mac 信息发送设备": "Mac Messages device",
  "同一台 Mac 发送员工小结和排工短信。代理令牌只显示一次。":
    "This Mac sends employee summaries and dispatch texts. The agent token appears once.",
  状态暂不可用: "Status unavailable",
  需升级代理: "Agent update required",
  可发送: "Ready to send",
  "信息 App 不可用": "Messages app unavailable",
  最后在线: "Last seen",
  修改排工短信设置: "Update dispatch text settings",
  "请先开启每日开门排位，再开启排工短信":
    "Enable daily opening order before turning on dispatch texts.",
  我: "Me",
  我的: "Profile",
  主要导航: "Main navigation",
  使用帮助: "Help",
  返回今日记工: "Back to today's records",
  网络已断开: "Offline",
  连接中: "Connecting",
  已同步: "Synced",
  刷新: "Refresh",
  重新加载: "Reload",
  重新检查: "Check again",
  关闭: "Close",
  取消: "Cancel",
  保存: "Save",
  删除: "Delete",
  恢复: "Restore",
  修改: "Edit",
  详情: "Details",
  操作: "Actions",
  "原因：": "Reason:",
  未填写: "Not provided",
  无: "None",
  系统: "System",
  全部: "All",
  其他: "Other",
  自定义: "Custom",
  "正在保存…": "Saving…",
  "正在加载…": "Loading…",
  加载更多: "Load more",
  收起: "Collapse",
  展开: "Expand",
  上移: "Move up",
  下移: "Move down",
  排序: "order",
  "↑ 上移": "↑ Move up",
  "↓ 下移": "↓ Move down",
  启用中: "Enabled",
  已停用: "Disabled",
  营业日: "Business date",
  店主: "Owner",
  经理: "Manager",
  角色: "Role",
  状态: "Status",
  项目: "Service",
  主要项目: "Main services",
  额外项目: "Add-ons",
  折扣: "Discounts",
  折扣项目: "Discounts",
  开始时间: "Start time",
  结束时间: "End time",
  分钟: "minutes",
  "金额（美元）": "Amount (USD)",
  金额美元: "Amount in USD",
  折扣美元: "Discount in USD",
  可留空: "Optional",
  条: "items",
  项: "items",
  个: "requests",
  单: "record",
  至: "to",

  // Offline and account entry.
  "网络已断开。当前不能新增、修改或结算；请保留本页，联网后再提交。":
    "You are offline. New records, edits, and settlements are unavailable. Keep this page open and submit after reconnecting.",
  "网络已恢复，可以继续操作。": "Connection restored. You can continue working.",
  当前离线: "You are offline",
  暂时无法连接店铺数据: "Store data is temporarily unavailable",
  "为了避免多台设备互相覆盖，离线时不允许新增、修改、删除、日结或结算。请检查网络后重新打开；尚未提交的页面请不要关闭。":
    "To prevent devices from overwriting each other, creating, editing, deleting, closing the day, and settling are unavailable offline. Check your connection and reopen the app. Keep pages with unsaved work open.",
  联网后刷新页面: "Refresh after reconnecting",
  "一天的账，清清楚楚。": "A clear view of every day's business.",
  "用手机快速记工、补充付款和小费。历史价格与提成会保留当时快照，不会因为后来修改设置而变化。":
    "Quickly record services, payments, and tips from your phone. Historical prices and commission snapshots stay unchanged when settings change later.",
  "手机、iPad、电脑实时同步": "Real-time sync across phone, iPad, and computer",
  现金与刷卡分开记录: "Track cash and card separately",
  工资和老板尚欠自动计算: "Automatic payroll and amount-owed calculations",
  登录: "Sign in",
  输入手机号码: "Enter phone number",
  密码登录: "Sign in with password",
  输入密码: "Enter password",
  验证身份: "Verify identity",
  输入短信验证码: "Enter SMS code",
  新用户注册: "New account",
  填写姓名并设置密码: "Enter your name and create a password",
  账号升级: "Account setup",
  设置登录密码: "Create sign-in password",
  手机号登录: "Phone sign-in",
  美国手机号码: "U.S. phone number",
  "正在登录…": "Signing in…",
  本地开发模式: "Local development mode",
  "不会发送短信，只用于这台电脑上的功能验证。":
    "No SMS will be sent. This is only for local testing on this computer.",
  使用此号码直接进入: "Continue with this number",
  账号: "Account",
  密码: "Password",
  "这个老账号还没有密码，请先使用验证码验证身份并设置密码。":
    "This existing account has no password yet. Verify your identity with an SMS code, then create one.",
  修改号码: "Change number",
  使用验证码登录: "Sign in with a code",
  验证码已发送到: "Code sent to",
  "6 位验证码": "6-digit code",
  "正在验证…": "Verifying…",
  确认验证码: "Verify code",
  重新发送: "Resend",
  名: "First name",
  姓: "Last name",
  "验证码已通过。设置密码后，以后可以直接用密码登录。":
    "Your code was verified. Create a password to sign in directly next time.",
  设置密码: "Create password",
  "8 至 72 个字符": "8–72 characters",
  再次输入密码: "Confirm password",
  完成注册并登录: "Create account and sign in",
  保存密码并登录: "Save password and sign in",
  "验证码仅用于注册、找回登录或更换设备；运营商可能收取短信费用。":
    "SMS codes are only used to register, recover access, or sign in on a new device. Carrier charges may apply.",
  "手机号码格式不正确，请输入 10 位美国号码": "Enter a valid 10-digit U.S. phone number",
  "请输入完整的 10 位美国手机号码": "Enter the complete 10-digit U.S. phone number",
  "发送或验证次数过多，请稍后再试": "Too many send or verification attempts. Try again later.",
  "短信发送已达到服务限额，请稍后联系店长":
    "The SMS service limit has been reached. Contact your manager later.",
  "安全验证未通过，请刷新页面后重试":
    "Security verification failed. Refresh the page and try again.",
  "安全验证凭据无效，请刷新页面后重试":
    "Security verification is invalid. Refresh the page and try again.",
  "安全验证凭据缺失，请刷新页面后重试":
    "Security verification is missing. Refresh the page and try again.",
  "当前网站尚未获得 Firebase 登录授权，请联系系统管理员":
    "This site is not authorized for Firebase sign-in. Contact the administrator.",
  "Firebase 尚未启用手机号码登录，请联系系统管理员":
    "Phone sign-in is not enabled in Firebase. Contact the administrator.",
  "Firebase 项目尚未启用短信登录所需的结算，请联系系统管理员":
    "Billing required for Firebase phone sign-in is not enabled. Contact the administrator.",
  "验证码已过期，请重新发送": "The code expired. Send a new one.",
  "验证码不正确，请检查后重试": "The code is incorrect. Check it and try again.",
  "网络连接失败，请检查网络后重试":
    "Network connection failed. Check your connection and try again.",
  "密码不正确，请检查后重试": "The password is incorrect. Check it and try again.",
  "登录失败，请重新尝试": "Sign-in failed. Try again.",
  "无法建立安全登录，请稍后再试": "A secure session could not be created. Try again later.",
  "暂时无法登录，请稍后再试": "Sign-in is temporarily unavailable. Try again later.",
  "验证码发送失败，请稍后再试": "The code could not be sent. Try again later.",
  "请输入 8 至 72 个字符的密码": "Enter a password with 8–72 characters",
  "密码登录失败，请重试": "Password sign-in failed. Try again.",
  "请输入短信中的 6 位验证码": "Enter the 6-digit code from the text message",
  "验证码已失效，请重新发送": "The code is no longer valid. Send a new one.",
  "验证码验证失败，请重试": "Code verification failed. Try again.",
  "验证码已通过，但登录服务连接失败，请重试":
    "The code was verified, but the sign-in service could not be reached. Try again.",
  "密码必须为 8 至 72 个字符": "Password must be 8–72 characters",
  两次输入的密码不一致: "The passwords do not match",
  请填写完整姓名: "Enter your full name",
  "注册失败，请重试": "Registration failed. Try again.",
  "密码设置失败，请重试": "The password could not be saved. Try again.",
  本地测试登录失败: "Local test sign-in failed",
  "手机登录尚未配置，请联系系统管理员":
    "Phone sign-in is not configured. Contact the administrator.",

  // Profile and store onboarding.
  "正在加载个人资料…": "Loading profile…",
  账号与偏好: "Account and preferences",
  个人资料: "Profile",
  姓名: "Name",
  个人资料已保存: "Profile saved",
  保存个人资料: "Save profile",
  当前工作区: "Current workspace",
  切换店铺: "Switch store",
  当前店铺: "Current store",
  我的店铺: "My stores",
  其他店铺: "Other stores",
  切换: "Switch",
  进入工作台: "Open workspace",
  以店主身份开设新店: "Open a store as its owner",
  "你还没有店铺，可以创建新店或使用店铺代码申请加入。":
    "Create a store or use a store code to request access.",
  "请输入该店店主或经理提供的代码。": "Enter the code from the store owner or manager.",
  更换店铺代码: "Change store code",
  "系统用账号资料中的「名」匹配已有员工档案。需要审批时，店主或经理会看到你填写的店内显示名称。":
    "We match existing employee profiles using the first name on your account. If approval is needed, the owner or manager sees the in-store name you enter here.",
  "正在检查…": "Checking…",
  "已获准加入的店铺已更新到列表。": "Approved stores have been added to the list.",
  "店铺列表暂无新增。": "No new stores in the list yet.",
  "今日、财务和店铺设置都会使用这里选择的店铺。":
    "Today, Finance, and Store settings will use the store selected here.",
  当前店铺已切换: "Current store changed",
  进入所选店铺: "Open selected store",
  "你目前还没有加入任何店铺。回到今日页面可以创建店铺或申请加入。":
    "You have not joined a store yet. Return to Today to create a store or request access.",
  两次输入的新密码不一致: "The new passwords do not match",
  账号安全: "Account security",
  修改密码: "Change password",
  首次设置密码: "Create first password",
  "修改前需要验证当前密码。新密码设置成功后即可用于手机号加密码登录。":
    "Verify your current password before changing it. The new password can then be used with your phone number to sign in.",
  "这个账号是通过验证码注册的，还没有密码。验证过的当前登录状态可以直接设置一个新密码。":
    "This account was registered with an SMS code and does not have a password. Your verified session can create one now.",
  当前密码: "Current password",
  新密码: "New password",
  再次输入新密码: "Confirm new password",
  密码已更新: "Password updated",
  "正在更新…": "Updating…",
  确认修改密码: "Change password",
  登录状态: "Sign-in session",
  退出账号: "Sign out",
  "退出后，这台设备会保留经过验证的登录状态。下次输入同一手机号码时可以直接登录，减少验证码短信。":
    "After signing out, this device keeps its verified Firebase state. Entering the same phone number next time may restore access without another SMS code.",
  "正在退出…": "Signing out…",
  退出: "Sign out",
  "正在加载记工表…": "Loading records…",
  首次使用: "First-time setup",
  先填写你的姓名: "Enter your name first",
  "姓名用于创建店铺、加入申请和审计记录。店内显示名之后可单独修改。":
    "Your name is used for store creation, access requests, and audit records. Your in-store display name can be changed later.",
  保存并继续: "Save and continue",
  "全店默认提成必须在 0% 到 100% 之间": "The store default commission must be between 0% and 100%",
  加入申请已提交: "Access request submitted",
  "店主或经理批准后，可检查审批结果来更新店铺列表。":
    "After the owner or manager approves your request, check the approval status to refresh your store list.",
  检查审批结果: "Check approval status",
  创建或加入店铺: "Create or join a store",
  "如果你是店主，请创建新店；如果你是员工，请使用店长提供的 6 位店铺代码。":
    "If you are an owner, create a new store. If you are an employee, use the 6-digit store code provided by the owner.",
  创建新店: "Create a new store",
  "设置项目、提成和营业日": "Set services, commissions, and business day",
  加入已有店铺: "Join an existing store",
  提交后等待店长批准: "Submit and wait for approval",
  返回: "Back",
  店铺名称: "Store name",
  "6 位店铺代码": "6-digit store code",
  "由你自己设置，今后员工使用这个代码申请加入":
    "Choose this code yourself. Employees will use it to request access.",
  时区: "Time zone",
  营业日截止时间: "Business-day cutoff",
  "全店默认提成（%）": "Store default commission (%)",
  "正在创建…": "Creating…",
  店铺代码: "Store code",
  不是这家店: "Not this store",
  店内显示名称: "In-store display name",
  "如果店长或经理已用这个名字创建了员工，提交后会自动关联原有记工和资料。":
    "If an owner or manager already created an employee with this name, your existing records and profile will be linked automatically.",
  "正在处理…": "Processing…",
  确认并提交加入申请: "Confirm and request access",
  查找店铺: "Find store",
  项目尚未设置: "Services are not configured",
  "请联系店长或经理完成主要项目设置后再开始记工。":
    "Ask an owner or manager to configure at least one main service before recording work.",
  首次设置: "Initial setup",
  设置店铺项目: "Set up store services",
  "主要项目至少一项；额外项目和折扣可以现在添加，也可以稍后在“店铺设置”中维护。底部可以进入财务、店铺设置和个人页面；记工和财务页面的导航栏都有 AI 助手固定入口。":
    "Add at least one main service. Add-ons and discounts can be added now or later in Store settings. Use the bottom navigation for Finance, Store settings, and Profile. The AI assistant has a fixed entry in the navigation on Work log and Finance.",
  项目全名: "Full service name",
  "例如：Body Massage": "Example: Body Massage",
  时长与价格: "Duration and price",
  "＋ 添加时长价格": "+ Add duration and price",
  "项目提成（%）": "Service commission (%)",
  "＋ 再加一个项目": "+ Add another service",
  "额外项目（可选）": "Add-ons (optional)",
  "例如：热石": "Example: Hot stone",
  "＋ 添加额外项目": "+ Add add-on",
  "折扣项目（可选）": "Discounts (optional)",
  "例如：会员优惠": "Example: Member discount",
  "＋ 添加折扣项目": "+ Add discount",
  确认设置并进入今日记工: "Save setup and open today's records",
  暂时无法打开系统: "The app is temporarily unavailable",
  "正在读取店铺数据…": "Loading store data…",
  今日记工: "Today's records",
  历史记工: "Past records",
  切换营业日: "Change business date",
  查看自己的营业日: "View your business date",
  查看营业日: "View business date",
  选择日结营业日: "Select closing business date",
  上个月: "Previous month",
  下个月: "Next month",
  有记工但未日结: "Records exist; day not closed",
  查看: "View",
  返回今天: "Return to today",
  当前营业日: "Current business date",
  "当前营业日：": "Current business date:",
  未来记工: "Future work records",
  "未来营业日；可提前添加员工": "Future business date; employees can be added in advance",
  "历史营业日；只显示你自己的记工": "Past business date; only your records are shown",
  "历史营业日；已日结时须先取消日结才能修改":
    "Past business date; reopen a closed day before editing",

  // Today board and record editor.
  待填写: "Not entered",
  礼卡: "Gift card",
  "记工卡片的付款金额中，细线框内是刷卡，未加框是现金；混合付款按“框内刷卡金额 + 无框现金金额”显示，例如刷卡 $30、现金 $50 会显示为 `[30]+50`。礼物卡付款会直接标出“礼卡”。":
    "On each record card, an outlined amount is a card payment and an unboxed amount is cash. Mixed payments show outlined card + unboxed cash; for example, $30 by card and $50 cash appears as [30]+50. Gift card payments are labeled Gift card.",
  "记工卡片的大费主数字显示原价（含加项），后面的小框显示实收付款拆分；待结账时小框显示折后应收金额。刷卡金额加框，现金金额不加框，混合付款用加号连接，礼卡带文字标识。折扣仍见右上角 off 标记；小费零金额显示 0，待结账显示待填写。":
    "Record cards show the original service price, including add-ons, followed by a small box with collected payment details. Pending records show the discounted amount due in the box. Card payments are outlined, cash is unboxed, mixed payments use plus signs, and gift cards are labeled. Discounts remain in the off badge. Zero tips show 0; pending tips show Not entered.",
  "已确认记录的实收服务费与应收金额不一致时，卡片右下角显示红色“！”。该标记不比较小费，小费为 0 不会触发。":
    "A red ! appears at the lower right of a confirmed record when collected service fees do not match the amount due. Tips are not part of this check, and a zero tip does not trigger it.",
  "现金＋刷卡": "Cash + card",
  现金: "Cash",
  刷卡: "Card",
  "金额为 0": "Zero amount",
  "没有找到这条异常记工，记录可能已被删除或不属于当前店铺。":
    "This flagged record was not found. It may have been deleted or may belong to another store.",
  请选择一个预设项目: "Select a preset service",
  请选择项目时长: "Select a service duration",
  请填写自定义项目名称: "Enter a custom service name",
  请填写自定义项目简称: "Enter a custom service short name",
  "项目金额请填写非负数，最多保留两位小数":
    "Enter a non-negative service amount with no more than two decimal places",
  "项目时长必须是 1 至 720 分钟的整数":
    "Service duration must be a whole number from 1 to 720 minutes",
  日期时间格式不正确: "The date and time format is invalid",
  "记工已保存，可稍后打开详情填写付款":
    "Record saved. Payment can be added later from the details.",
  今日全店汇总: "Today's store summary",
  "大费总额（折扣前）": "Gross service fees (before discounts)",
  小费总额: "Total tips",
  折扣总额: "Total discounts",
  "大费总额－折扣总额＋小费总额－员工应得":
    "Gross service fees − discounts + tips − employee earnings",
  店铺收入: "Store income",
  今日操作: "Today's actions",
  "已上班，并加入今日表格": "You are on the board for today",
  "正在上班…": "Clocking in…",
  上班: "Clock in",
  查看全店日结: "View store closing",
  全店日结: "Store closing",
  已隐藏员工管理: "Hidden employee management",
  "隐藏后排工视为该日未上班，后续生成顺序会跳过该日；记工和财务保留。恢复后重新计入出勤，今日已有顺序需重新生成。":
    "Hidden employees count as absent for that date when generating later orders. Records and finances are preserved. Restoring includes the attendance again; regenerate today's existing order to apply the change.",
  收起隐藏内容: "Hide hidden employees",
  查看隐藏内容: "Show hidden employees",
  条记工: "records",
  恢复显示: "Show again",
  "员工操作统一使用“隐藏”。今天或未来有未删除的实际记工（含待结账）时只隐藏，否则移除当天员工行和班次。占位和已删除记工不阻止移除，原记录保留；重新加入后显示原占位，已删除记工仍可从回收站恢复。店主或经理可隐藏或恢复历史员工，已日结历史也允许，历史行和班次始终保留。隐藏后排工视为该日未上班，后续生成顺序会跳过该日，记工和财务保留。在“已隐藏员工”中恢复后重新计入出勤；今日已有顺序需点击“重新生成今日顺序”。今天或未来已日结时须先取消日结才能隐藏或恢复。":
    "Staff actions use one Hide button. Today or future rows with undeleted service records, including pending payments, are hidden; otherwise the employee row and shifts are removed. Placeholders and deleted records remain intact: rejoining shows the original placeholders, and deleted records can still be restored from the recycle bin. Owners and managers can hide or restore historical rows, including closed dates; historical rows and shifts are always retained. Hidden attendance is skipped when generating later orders; records and finances are preserved. Restore from Hidden employees to include attendance again, then regenerate today's existing order. Reopen closed current or future dates before hiding or restoring attendance.",
  "这个营业日已经日结。记工和结算内容只读；店长或经理仍可调整员工行显示，如需修改其他内容请先取消日结。":
    "This business date is closed. Records and settlements are read-only. Owners and managers may still change row visibility; reopen the day before making other changes.",
  今日员工记工表: "Today's employee records",
  历史员工记工表: "Past employee records",
  我的历史记工表: "My past records",
  今日表格还是空的: "Today's board is empty",
  这个营业日没有记工: "There are no records for this business date",
  这个营业日没有你的记工: "You have no records for this business date",
  "点击上方“上班”，把自己加入今日表格。": "Select Clock in above to add yourself to today's board.",
  "店长或经理可以把参与记工的员工加入今日表格。":
    "An owner or manager can add participating employees to today's board.",
  "可以选择其他营业日继续查看。": "Select another business date to continue.",
  "这里只会显示你自己的历史记录，可以选择其他营业日继续查看。":
    "Only your records are shown here. Select another business date to continue.",
  未定: "TBD",
  空闲: "Available",
  已结: "Settled",
  已下班: "Off duty",
  未上班: "Not on duty yet",
  正在上工: "In service",
  金额异常: "Payment mismatch",
  现金未结: "Cash unsettled",
  员工现金尚未结清: "Employee cash is unsettled",
  "还有员工没有结现金，是否强制日结？": "Some employees still have cash due. Force closing?",
  已隐藏: "Hidden",
  隐藏: "Hide",
  "未日结也可从个人日结逐人发送，发送状态显示在下方。":
    "Before closing the day, send messages from each employee closing. Delivery status appears below.",
  已结现金: "Cash settled",
  取消已结现金: "Undo cash settlement",
  现金尚未结清: "Cash not yet settled",
  "已结现金：当天现金大费和小费已结清":
    "Cash settled: service fees and tips for this day are fully settled",
  "店主和经理可在个人日结页面随时发送短信，无需先日结；也可点击“已结现金”或取消，标记当天现金大费和小费是否结清。":
    "Owners and managers can send an employee closing message before or after closing the day, and mark or undo settlement of the day's cash service fees and tips.",
  "已经日结的日期会在记工页面显示“取消日结”按钮；取消后即可修改该日记工，无需填写理由。":
    "Closed dates show a Reopen day button on the work board. Reopening allows edits without requiring a reason.",
  个人日结: "Employee closing",
  短信队列: "SMS queue",
  重新加载短信队列: "Reload SMS queue",
  已发送: "Sent",
  已提交: "Submitted",
  已送达: "Delivered",
  排队: "Queued",
  发送中: "Sending",
  失败: "Failed",
  取消发送: "Cancel sending",
  员工小结发送状态: "Employee summary delivery status",
  类型: "Type",
  语言: "Language",
  排队时间: "Queued at",
  号码缺失: "Phone number missing",
  首次: "First send",
  补发: "Resend",
  仅可逐人补发: "Resend one employee at a time",
  请填写有效的开始时间: "Enter a valid start time",
  暂时无法读取店铺: "The store cannot be loaded right now",
  正在发送: "Sending",
  等待发送: "Waiting to send",
  员工小计短信: "Employee subtotal messages",
  "还没有员工小计发送记录。": "No employee subtotal messages have been sent yet.",
  重发: "Resend",
  "已加入 Mac 信息发送队列，可在全店日结页面查看发送状态":
    "Added to the Mac Messages queue. Check its status on the store closing page.",
  "礼物卡总金额必须大于 0": "The gift card total must be greater than 0",
  未开启: "Off",
  未日结: "Not closed",
  "已发出·未确认送达": "Sent · delivery unconfirmed",
  送达待核对: "Check delivery",
  "送达状态由 Mac 信息 App 同步。短信可能没有送达回执；重发前请在接收手机上核对。":
    "Delivery status comes from Messages on the Mac. SMS may have no delivery receipt. Check the recipient’s phone before resending.",
  "已开始发送，请在接收手机上核对。": "Sending started. Check the recipient’s phone.",
  "请先在接收手机上核对上一条短信。确认重新发送？":
    "Check the recipient’s phone for the previous message first. Send it again?",
  "已提交·未确认送达": "Submitted · delivery unconfirmed",
  长图已提交: "Long image submitted",
  提交时间: "Submitted at",
  "提交时间／错误": "Submitted at / error",
  短信发送队列详情: "SMS delivery queue details",
  查看短信队列详情: "View SMS queue details",
  发送员工小结: "Send employee closings",
  短信发送给员工: "Send to employee by message",
  "正在排队…": "Queueing…",
  接收个人日结短信: "Receive employee-closing messages",
  "请输入 10 位美国电话号码": "Enter a 10-digit US phone number",
  "店主可在这里修改名字、默认提成和短信设置；店主身份通过转移流程修改。":
    "Owners can edit their name, default commission and text settings here. Ownership changes require a transfer.",
  专用接收号码: "Dedicated recipient number",
  "此成员没有注册手机号，请先填写短信接收号码，再开启接收个人日结短信。":
    "This member has no registered phone number. Enter a message recipient number before enabling employee-closing messages.",
  图片语言: "Image language",
  使用店铺默认: "Use store default",
  个人日结默认语言: "Default closing image language",
  "Mac 信息代理": "Mac Messages agent",
  员工小结发送设备: "Employee closing delivery device",
  历史记录只读: "Past records are read-only",
  待结账: "Pending",
  小费: "Tips",
  有加项: "Add-ons",
  有备注: "Has a note",
  "· 有加项": "· Add-ons",
  新增记工: "Add record",
  "在每周排工中确认包含休息者的完整全职顺序，可拖动全职整行或用键盘调整；全职置顶，兼职在下。":
    "In Weekly schedule, confirm the complete full-time order including resting staff. Drag full-time rows or use the keyboard; full-time staff appear above part-time staff.",
  "兼职按本人最近可见出勤名次先占位，同目标较早出勤者优先；全职每个营业日内部轮转，休息照算，再依次填空。没有出勤历史的新人统一最后。":
    "Part-time staff reserve slots from their latest visible attendance, with earlier dates winning equal targets. Full-time staff rotate on working days including personal rest days, then fill gaps. All newcomers follow returning staff.",
  "点击“保存设置”同时保存每周出勤与所选日期的全职内部顺序；保存后当前表格保持原顺序，需要主动点击生成或重新生成。":
    "Save settings submits weekly attendance and the selected date’s full-time internal order together. The current board keeps its order until you explicitly generate or regenerate it.",
  "员工行上移、下移只调整当天显示，不改变全职内部顺序。完整历史的新日期自动初始化；无人排工的空表视为休业，缺表则需在每周排工重新确认内部顺序。":
    "Moving employee rows only changes that day’s display, not the full-time queue. New dates with complete history initialize automatically. Empty boards mean nonworking days; missing boards require confirming a new internal order in Weekly schedule.",
  "兼职先占位，全职按独立内部顺序填空，新人最后。":
    "Part-time staff reserve positions, full-time staff fill gaps from their independent queue, and newcomers come last.",
  已生成今日顺序: "Today’s order has been generated",
  已生成所选日期顺序: "The selected date’s order has been generated",
  "请在每周排工中确认所选日期的全职内部顺序，保存后再次生成":
    "Confirm the selected date’s full-time internal order in Weekly schedule, save, then generate again",
  不能修改过去日期的全职内部顺序: "The internal full-time order cannot be changed for a past date",
  "该营业日已经日结，不能修改内部顺序": "This date is closed; its internal order cannot be changed",
  "全职名单已变化，请重新打开每周排工后保存":
    "The full-time roster has changed. Reopen Weekly schedule before saving",
  "表格已变化，请重新打开后保存": "The board has changed. Reopen settings before saving",
  排序依据: "Ranking explanation",
  每日开门排位: "Daily opening order",
  "为每日看板自动排列员工顺序。": "Automatically order employees on the daily board.",
  "当前店铺暂无可用的自动排位规则，可在看板手动调整顺序。":
    "This store has no available automatic ordering rules. Adjust the order manually on the board.",
  排位规则: "Ordering rule",
  手动排工: "Manual ordering",
  店主用工类型: "Owner employment type",
  请选全职或兼职: "Select full-time or part-time",
  请选择店主用工类型: "Select the owner’s employment type.",
  "新店默认使用每周出勤和手动调序。可在店铺设置中开启每日开门排位并选择规则。":
    "New stores start with weekly attendance and manual ordering. Turn on Daily opening order and choose a rule in Store settings.",
  "首位轮到队尾：取此前最近一个有可见员工的看板，把首位移到末尾再筛选当天出勤。缺席者按各自最近一次出勤名次追加，同名次时较早出勤者在前，无历史者排最后。":
    "First to last rotation uses the last staffed board. Move its first person to the end and keep employees working today. Append those who were absent by their last position, with the earlier date first for ties. Employees with no history go last.",
  "使用全职／兼职轮转前，请在成员管理中设置每位在职服务人员的用工类型。":
    "Set the employment type for each active service provider in Members before using full-time / part-time rotation.",
  请选择排位规则: "Select an ordering rule",
  "全职／兼职轮转": "Full-time / part-time rotation",
  首位轮到队尾: "First to last rotation",
  "以前一有排工日的可见顺序轮转，首位移到队尾。上次缺席者按各自最近的出勤名次追加，同名次时较早出勤者在前，无历史者排最后。":
    "Move the first employee on the last staffed board to the end. Append those who were absent by their latest attendance position, with the earlier date first for ties. Employees with no history go last.",
  "兼职先占位，全职按内部队列填空。请先在成员管理中为所有参与记工的在职人员设置全职或兼职。":
    "Part-time staff claim their slots first. Full-time staff fill the gaps from their internal queue. Set the employment type for all active service providers in Members first.",
  "保存设置后，可在今日看板生成顺序。":
    "After saving, you can generate the order on today’s board.",
  请先选择排位规则: "Select an ordering rule first.",
  当前店铺没有权限使用所选排位规则: "The selected ordering rule is unavailable to this store.",
  生成所选日期顺序: "Generate selected date’s order",
  重新生成顺序: "Regenerate order",
  复制排工顺序: "Copy work order",
  排工顺序已复制: "Work order copied",
  "复制排工顺序失败，请重试。": "Could not copy the work order. Please try again.",
  生成今日顺序: "Generate today's order",
  重新生成今日顺序: "Regenerate today's order",
  生成今日员工顺序: "Generate today's employee order",
  "全职/兼职": "Full-time / part-time",
  "开启前必须先在成员管理中为所有参与记工的在职人员设置全职或兼职。本功能只排列员工顺序，不管理每个工。":
    "Before enabling, set every active service provider as full-time or part-time in Member management. This feature only orders employees; it does not manage individual jobs.",
  "填写名字和全职/兼职。员工以后注册账号并用相同名字加入本店时，系统会自动关联这份资料和已有记工。":
    "Enter the employee's name and full-time/part-time status. If they later register and join with the same name, the system links this profile and its existing records automatically.",
  "这个营业日已经日结。记工、员工顺序和显示状态均为只读；如需修改请先取消日结。":
    "This business day is closed. Records, employee order, and visibility are read-only; cancel the closing before making changes.",
  "这个营业日已经日结。可隐藏或恢复员工出勤，影响后续生成顺序；修改记工或员工顺序仍须先取消日结。":
    "This business day is closed. You may hide or restore attendance to affect later generated orders. Reopen the day before editing records or employee order.",
  全职: "Full-time",
  兼职: "Part-time",
  未设置排工类型: "Employment type not set",
  移除: "Remove",
  大费: "Service fees",
  应得: "Earnings",
  员工与排工操作: "Staff and scheduling actions",
  手动添加员工到今日表格: "Manually add an employee to today's board",
  员工已加入今日表格: "Employee added to today's board",
  添加员工: "Add employee",
  快速记工: "Quick record",
  记工模式: "Record mode",
  正常排工: "Normal rotation",
  改为待结账: "Set payment pending",
  详细记工: "Detailed entry",
  占位: "Placeholder",
  确认: "Confirm",
  删除占位: "Delete placeholder",
  恢复占位: "Restore placeholder",
  占位已保存: "Placeholder saved",
  占位已删除: "Placeholder deleted",
  "此工跳过该员工，只在主表占位，不计入记工数或任何金额。时间仅用于日期归属和排序。":
    "Skip this employee for this turn. The placeholder appears only on the board and adds no service count or amounts. Its time determines the date and order only.",
  "确认删除这张占位小卡吗？删除后主表将隐藏，店长或经理可以从回收站恢复。":
    "Delete this placeholder card? It will be hidden from the board. An owner or manager can restore it from the recovery page.",
  "这个营业日已经日结，请先取消日结再删除占位。":
    "This business date is closed. Reopen it before deleting the placeholder.",
  "此工需要跳过该员工时，先选择弹窗顶部的“占位”模式，下方仅保留开始时间和“确认”，调整时间后点击“确认”保存。主表小卡显示两条从角落连接到对角的 X 形线条，顶部显示所选时间，不记录项目、付款或金额；占位计入员工小卡左侧数量，不计入财务记工数、财务、工资、日结和工作状态。时间仅决定日期归属和排序；删除时点击卡内「删除占位」，再点「确认删除」。店长或经理可从回收站恢复。":
    "To skip this employee for a turn, select Placeholder mode at the top of the dialog. Only Start time and Confirm remain below. Adjust the time, then click Confirm to save. Its board card shows two corner-to-corner diagonal lines forming an X, with the selected time at the top. It records no service, payment, or amounts. It counts toward the employee-card left-side badge but is excluded from financial service counts, Finance, payroll, daily closing, and work status. The time determines the date and order only. To delete it, choose Delete placeholder on the card and then Confirm delete. An owner or manager can restore it from the recovery page.",
  "恢复后会重新显示在主表；普通记工重新计入财务，占位只计入员工小卡左侧数量，不计入财务记工数或任何金额。若该营业日已日结，请先到财务页面取消日结。":
    "Restored records return to the board. Regular services are included in financial totals again; placeholders count only toward the employee-card left-side badge and add no financial service count or amounts. If the business date is closed, reopen it from Finance first.",
  不算排工: "Exclude from rotation",
  高亮标记: "Highlight",
  已高亮: "Highlighted",
  高亮记工: "Highlighted records",
  项目类型: "Service type",
  预设项目: "Preset service",
  "＋ 自定义项目": "+ Custom service",
  选择项目: "Select service",
  "没有可用项目，请先在项目设置中添加。":
    "No services available. Add one in service settings first.",
  "没有启用中的预设项目，可切换到自定义项目。":
    "No preset services are enabled. Switch to a custom service.",
  选择时长与价格: "Select duration and price",
  请选择时长与价格: "Select a duration and price",
  请选择项目时长与价格: "Select a service duration and price",
  "档位名称（可选）": "Option name (optional)",
  添加价格档: "Add price option",
  "同一时长可添加不同原价。每档可设置固定减免金额或百分比，例如 10 或 15%。":
    "A duration can have several list prices. Each option can have a fixed or percentage discount, such as 10 or 15%.",
  同一时长不能重复设置相同原价: "Each list price for a duration must be distinct",
  "项目价格档已变动，请刷新后重新选择": "The price option changed. Refresh and choose again.",
  "名称、价格和可用时长以项目设置为准。同一时长有多档时，可在指令中加上档位名称或档价。":
    "Services, prices, and durations come from service settings. Include the option name or price when a duration has several prices.",
  项目价格档: "Service price option",
  价格档: "Price option",
  选择时长: "Select duration",
  按规则: "Default",
  请先选择项目再确认付款: "Select a service before confirming payment",
  暂不选择项目: "Leave service unselected",
  请先选择项目: "Select a service first",
  待选项目: "Select service",
  "没有可用时长，请先在项目设置中添加。":
    "No durations are available. Add one in service settings first.",
  "也可按 Enter 保存；备注框内按 Enter 换行。":
    "You can also press Enter to save. Enter in notes adds a line break.",
  项目名称: "Service name",
  项目简称: "Service short name",
  "例如 80": "Example: 80",
  "时长（分钟）": "Duration (minutes)",
  "例如 60": "Example: 60",
  "自定义项目无需审批，提成按该员工默认比例；未设置时使用全店默认比例。系统会保留审计记录。":
    "Custom services do not require approval. Commission uses the employee default, or the store default when none is set. An audit record is retained.",
  "保存后先显示为浅橙色“待结账”，付款和小费可以稍后补充。":
    "After saving, the record appears in light orange as Pending. Payment and tips can be added later.",
  "需要重点跟进时，点击弹窗顶部的“高亮标记”；保存后首页整张记工卡会显示浅灰绿色背景，不另显示右上角星标。详情页也可随时添加或取消高亮。":
    "For records that need special attention, select Highlight at the top of the dialog. After saving, the entire record card uses a muted sage background on the home page without a separate star badge at the upper right. You can also add or remove the highlight from record details.",
  保存记工: "Save record",
  记工已保存: "Record saved",
  记工修改已保存: "Record changes saved",
  记工已删除: "Work record deleted",
  删除已撤销: "Deletion undone",
  记工详情: "Record details",
  记工记录: "Work record",
  所属员工: "Employee",
  历史项目: "Historical service",
  "（历史项目）": "(historical service)",
  自定义项目: "Custom service",
  项目时长与价格: "Service duration and price",
  "分钟（历史档位）": "minutes (historical option)",
  "主要项目金额（美元）": "Main service amount (USD)",
  "本单主要项目提成（%）": "Commission for this main service (%)",
  只有店长或经理可以修改: "Only owners and managers can change this",
  "＋ 添加": "+ Add",
  本单没有额外项目: "No add-ons on this record",
  额外项目名称: "Add-on name",
  额外项目金额: "Add-on amount",
  额外项目提成百分比: "Add-on commission percentage",
  "加时（分钟）": "Added time (minutes)",
  "提成（%）": "Commission (%)",
  "提成 %（留空按规则）": "Commission % (blank uses rules)",
  本单已手动移除自动折扣: "Automatic discount removed from this record",
  "高亮记工不应用周一至周四自动折扣。":
    "Highlighted records do not receive the Monday–Thursday automatic discount.",
  项目时长自动折扣: "Service duration discount",
  "仅停用本单的自动折扣。": "Automatic discounts are disabled for this record only.",
  移除自动折扣: "Remove automatic discounts",
  "时长、价格与自动折扣": "Duration, pricing, and automatic discounts",
  "每个时长可填固定减免金额或百分比，例如 10 或 15%。留空即无自动折扣。折扣只按主要项目金额计算。":
    "Enter a dollar amount or percentage for each duration, such as 10 or 15%. Leave blank to skip the discount. Discounts apply to the main service price.",
  "项目原价（美元）": "Base price (USD)",
  "金额或 %": "Amount or %",
  折后项目价: "Service price after discount",
  折后: "After discount",
  "时长必须是 1 到 720 分钟": "Enter a duration from 1 to 720 minutes.",
  请填写有效的项目原价: "Enter a valid base price.",
  请检查自动折扣: "Check the automatic discount.",
  自动折扣金额不能超过该时长的原价: "The discount cannot exceed the base price for this duration.",
  "只影响这笔记工，不会关闭店铺的周一至周四自动折扣规则":
    "This affects only this record and does not disable the store's Monday–Thursday discount rule",
  恢复自动折扣: "Restore automatic discount",
  "系统按营业日和折前大费自动应用，保存时会重新判断":
    "Applied automatically from the business date and pre-discount service fees; evaluated again when saved",
  周一至周四自动折扣: "Monday–Thursday automatic discount",
  保存时将按当前店铺规则重新应用: "The current store rule will be applied when saved",
  本单没有折扣: "No discounts on this record",
  折扣名称: "Discount name",
  折扣金额: "Discount amount",
  折扣金额或百分比: "Discount amount or percentage",
  "例如 10 或 10%": "e.g. 10 or 10%",
  "可输入金额或百分比（如 10%）；百分比按大费与全部加项合计计算。":
    "Enter an amount or percentage (e.g. 10%); percentages apply to service fees plus all add-ons.",
  "折扣请输入非负金额或 0–100% 的百分比，最多两位小数":
    "Enter a non-negative discount amount or a percentage from 0–100%, with up to two decimal places",
  "折扣金额超出范围或百分比超过 100%": "Discount amount is out of range or percentage exceeds 100%",
  客人付款: "Customer payment",
  "现金大费与刷卡大费至少填一项。现金小费和刷卡小费都可以留空，系统会按 0 处理并允许结算。":
    "Enter at least one cash or card service-fee amount. Both tip fields may be blank; they will be treated as zero and the record can still be settled.",
  "实收金额全为 0 或空白时保存为待结账；录入付款后，大费至少填一项，小费空白按 0 处理。":
    "Zero or blank receipts save as pending. When entering payment, specify at least one service fee; blank tips count as 0.",
  "现金大费（美元）": "Cash service fees (USD)",
  "刷卡大费（美元）": "Card service fees (USD)",
  "可留空，按 0 计算": "Optional; treated as 0",
  "空白按 0": "Blank = 0",
  小费已人工结算: "Tips manually settled",
  大费已人工结算: "Service fees manually settled",
  本单金额摘要: "Record amount summary",
  折后应收: "Due after discounts",
  折扣前大费: "Service fees before discounts",
  请检查金额: "Check amounts",
  已保存员工大费工资: "Saved employee service wages",
  "实收为 0 或留空时保存为待结账。结账至少填写一项大费。":
    "Zero or blank receipts save as pending. Enter at least one service fee to confirm payment.",
  多收: "over",
  少收: "under",
  "删除原因（可不填）": "Deletion reason (optional)",
  删除记录: "Delete record",
  确认删除: "Confirm delete",
  "实收金额全为 0 或空白，可不选项目保存为待结账，之后仍可补录付款。":
    "Receipts are zero or blank. Save keeps payment pending without selecting a service; add payment later.",
  "点击保存会校验付款信息；完整时同时确认付款。小费留空按 0 处理。":
    "Save validates the payment details and confirms payment when they are complete. Blank tips are treated as 0.",
  实收服务费与应收金额不一致: "Collected service fees do not match the amount due",
  仅保存修改: "Save changes only",
  "正在确认…": "Confirming…",
  保存并重新确认付款: "Save and reconfirm payment",
  保存并确认付款: "Save and confirm payment",
  "店里应发给员工的现金大费工资；现金小费由员工自行收取。":
    "Cash service-fee wages payable by the store; employees collect cash tips directly.",
  "按折前金额和提成比例计算；混合付款先将店铺承担的折扣补回现金大费，再分摊工资。":
    "Wages use pre-discount amounts and commission rates. For mixed payments, restore store-funded discounts to the cash service basis before allocating wages.",
  "已结现金：当天现金大费工资已发放":
    "Cash settled: cash service-fee wages for this day have been paid",
  "每位员工可从今日员工行或财务页查看自己的个人日结；其中“现金大费”是店里应发给员工的现金大费工资，按折前金额和提成比例计算；混合付款先将店铺承担的折扣补回现金大费，再分摊工资，现金小费由员工自行收取。":
    "Employees can open their daily closing from Today or Finance. Cash service fees show wages payable by the store, using pre-discount amounts and commission rates. For mixed payments, restore store-funded discounts to the cash service basis before allocating wages; employees collect cash tips directly.",
  "店主和经理可在个人日结页面随时发送短信，无需先日结；也可点击“已结现金”或取消，标记当天现金大费工资是否已发放。":
    "Owners and managers can send an employee closing message before or after closing the day, and mark or undo payment of cash service-fee wages.",
  "这里只显示你自己的收入、现金大费和非现金分红，不会加载或展示全店及其他员工日结。":
    "Only your earnings, cash service-fee wages, and non-cash allocation are shown. Store-wide and other employee data is not loaded or displayed.",
  现金大费: "Cash service fees",
  刷卡大费: "Card service fees",
  现金小费: "Cash tips",
  刷卡小费: "Card tips",
  "现金大费和刷卡大费至少填写一项；免费服务请填写 0":
    "Enter at least one cash or card service-fee amount; enter 0 for a free service",
};

Object.assign(ENGLISH_TRANSLATIONS, {
  // Finance, closing, and payroll.
  支票: "Check",
  词条解释: "Definition",
  计算方法: "Calculation",
  "· 组成明细": "· Breakdown",
  "条记工；表格可左右滑动查看全部金额。":
    "records; scroll the table horizontally to see every amount.",
  加项: "Add-ons",
  大费基数: "Service-fee base",
  折后大费: "Service fees after discounts",
  客人总付款: "Total customer payment",
  大费工资: "Service-fee wages",
  员工总收入: "Employee earnings",
  店长个人总收入: "Owner's personal earnings",
  已确认: "Confirmed",
  "当前范围没有明细记录。": "There are no detail records in this range.",
  财务数据: "Financial data",
  应交店铺现金: "Cash due to the store",
  员工留存现金: "Cash kept by employee",
  暂时无法读取财务数据: "Financial data is unavailable",
  "网络已断开，请联网后重试": "You’re offline. Reconnect and try again.",
  已取消发送: "Delivery canceled",
  已完成日结: "Business day closed",
  已撤销现金交接: "Cash handoff reversed",
  现金交接已确认: "Cash handoff confirmed",
  全部现金交接已确认: "All cash handoffs confirmed",
  工资结算已保存: "Payroll payment saved",
  工资结算已恢复: "Payroll payment restored",
  工资结算已删除: "Payroll payment deleted",
  "正在加载财务数据…": "Loading financial data…",
  财务与结算: "Finance and settlements",
  数据按店铺营业日和历史快照计算: "Calculated from store business dates and historical snapshots",
  财务页面: "Finance page",
  财务汇总: "Financial summary",
  月度汇总: "Monthly summary",
  现金结算: "Cash settlement",
  现金明细: "Cash details",
  现金结清状态: "Cash settlement status",
  "普通员工仍有现金待结时，须结清或确认强制日结。强制日结后仍可结清现金。":
    "If staff have cash due, settle it or confirm a forced closing. Cash can still be settled afterward.",
  现金结算暂不可用: "Cash settlement is temporarily unavailable",
  "正在加载现金结算…": "Loading cash settlement…",
  重新加载现金: "Reload cash settlement",
  日结: "Daily closing",
  我的日结: "My closing",
  工资结算: "Payroll settlement",
  工资结算明细: "Payroll settlement details",
  结算条件: "Settlement details",
  工资构成: "Earnings breakdown",
  区间工资合计: "Total earnings for period",
  "包含所选范围内已结与未结工资。":
    "Includes settled and unsettled earnings in the selected range.",
  待付款确认: "Awaiting payment confirmation",
  无可结算记工: "No records to settle",
  仅查看结算: "Statement only",
  结算单预览: "Settlement preview",
  待生成结算单: "Ready to create a statement",
  "正在生成结算单…": "Creating statement…",
  "生成后可核对大费、小费与未结金额。":
    "Review service pay, tips, and unsettled earnings after creating the statement.",
  "生成结算单不会登记付款。": "Creating a statement does not record a payment.",
  请选择结束日期: "Select an end date",
  "已登记的实付工资与历史调整。": "Recorded wage payments and historical adjustments.",
  员工结算区: "Employee settlement",
  生成区间结算单: "Create range settlement",
  "生成后点击“已结算”，自动登记这张结算单的已付工资。":
    "After generating, click ‘Settled’ to record the paid wages from this settlement.",
  已结算: "Settled",
  已登记结算: "Settlement recorded",
  "选择员工和日期范围，结算单始终包含已结与未结记录。":
    "Select an employee and date range. The statement includes both settled and unsettled records.",
  "没有可查看的在职成员。": "There are no active members to view.",
  付款登记: "Record payment",
  登记工资付款: "Recorded payroll payment",
  登记付款: "Record payment",
  "本次实付金额（美元）": "Payment amount (USD)",
  登记后未结余额: "Balance after payment",
  抵扣此前付款: "Deduct earlier payments",
  "如有尚未计入本次余额的历史付款，可在此抵扣。此前付款应已登记到账本或现金结算中。":
    "Deduct earlier payments that are still reflected in the outstanding balance. Those payments should already be recorded in the payroll ledger or cash settlement.",
  "金额需精确到美分，实付与抵扣合计不能超过本次未结金额。":
    "Use whole cents. The payment and deduction together cannot exceed the outstanding amount.",
  结算单汇总: "Settlement summary",
  抵扣说明: "About deductions",
  本次未结金额: "Unsettled amount",
  "抵扣金额（美元）": "Deduction (USD)",
  本次实付金额: "Payment amount",
  "抵扣此前已付金额；此前付款应已登记到账本或现金结算中。本次只登记实付金额，并确认所选日期和来源结清。":
    "Deduct earlier payments already recorded in payroll or daily cash settlements. Record only the payment made now and confirm the selected dates and sources as settled.",
  "抵扣金额需精确到美分，且不能超过本次未结金额。":
    "Enter a deduction to the cent, no greater than the unsettled amount.",
  已确认结清: "Confirmed settled",
  已付款: "Paid",
  日期范围: "Date range",
  历史记录未指定: "Not specified in historical record",
  请选择工资来源: "Select earnings source",
  工资类型: "Earnings type",
  "抵扣此前已付金额；此前付款应已登记到账本或现金结算中。本次只登记实付金额，并确认所选日期、来源和工资类型结清。":
    "Deduct payments already recorded in the payroll ledger or cash settlement. Record only this payment and confirm the selected dates, sources, and earnings types.",
  工资来源: "Earnings source",
  "刷卡＋礼物卡": "Card + gift card",
  生成结算单: "Create settlement",
  员工区间结算: "Employee range settlement",
  短信发送: "Message delivery",
  保存图片: "Save image",
  发送记录: "Delivery history",
  "正在读取发送记录…": "Loading delivery history…",
  "还没有短信发送记录。": "There is no message delivery history yet.",
  关闭短信发送记录: "Close message delivery history",
  现金工资合计: "Total cash earnings",
  "刷卡＋礼卡大费工资": "Card + gift-card service-fee wages",
  "刷卡＋礼卡小费": "Card + gift-card tips",
  非现金工资合计: "Total non-cash earnings",
  现金收入: "Cash earnings",
  "刷卡＋礼卡收入": "Card + gift-card earnings",
  区间总收入: "Range earnings",
  按日记工: "Records by day",
  "每天先展示当日总结，再按时间排列记工。":
    "Each day starts with a daily summary, followed by records ordered by time.",
  当日总结: "Daily summary",
  本日合计: "Daily total",
  当日总收入: "Daily earnings",
  本笔收入: "Record earnings",
  "仅统计付款已确认记工；列表最多支持 999 笔。":
    "Confirmed work records only; the list supports up to 999 records.",
  "日期／时间": "Date / time",
  "项目／加项": "Service / add-ons",
  所选付款实收: "Selected payment collected",
  所选大费工资: "Selected service-fee wages",
  "店铺收入 = 营业额 + 所选非礼卡小费 − 所选员工收入。营业额已扣除所选礼卡大费，不再扣除整笔礼卡核销。按付款方式筛选时，员工收入只计算对应来源。":
    "Store income = revenue + selected non-gift-card tips − selected employee earnings. Revenue already excludes gift-card service payments, so do not deduct full redemptions again. Payment-method filters include only earnings from the selected sources.",
  所选小费: "Selected tips",
  本笔所选收入: "Selected earnings",
  本笔总收入: "Record earnings",
  "当前范围没有符合条件的已确认记工。": "There are no matching confirmed records in this range.",
  短信发送记录: "Message delivery history",
  区间: "Period",
  分类: "Category",
  附件进度: "Attachment progress",
  接收号码: "Recipient",
  尝试: "Attempts",
  错误: "Error",
  全部完成: "Complete",
  长图发送失败: "Long image failed",
  发送失败: "Failed",
  已取消: "Cancelled",
  长图已发送: "Long image sent",
  正在发送长图: "Sending long image",
  长图待发送: "Long image pending",
  重试长图: "Retry long image",
  重发长图: "Resend long image",
  重试未完成附件: "Retry unfinished attachment",
  "确认取消这条结算短信任务？": "Cancel this settlement delivery?",
  筛选范围: "Filter range",
  "先选日期；需要时再限定员工、付款方式和金额类型。":
    "Choose dates first, then narrow by employee, payment method, or amount type when needed.",
  "先选日期；需要时再限定员工、付款方式、金额类型和高亮状态。":
    "Choose dates first, then narrow by employee, payment method, amount type, or highlight status when needed.",
  导出当前结果: "Export current results",
  快捷日期范围: "Quick date range",
  今天: "Today",
  "最近 7 天": "Last 7 days",
  本月: "This month",
  开始日期: "Start date",
  结束日期: "End date",
  "员工（可多选）": "Employees (select multiple)",
  选择员工: "Select employees",
  全部员工: "All employees",
  清除: "Clear",
  金额类型: "Amount type",
  标记: "Flag",
  查看所有记工: "View all records",
  仅查看高亮记工: "Highlighted records only",
  排除高亮记工: "Exclude highlighted records",
  "★ 高亮": "★ Highlighted",
  "大费＋小费": "Service fees + tips",
  仅大费: "Service fees only",
  仅小费: "Tips only",
  查看结果: "View results",
  清除员工: "Clear employees",
  全部已确认: "All confirmed",
  不含额外项目: "Excludes add-ons",
  全部加项金额: "All add-on amounts",
  "主要项目＋额外项目": "Main services + add-ons",
  不降低员工提成工资: "Does not reduce employee commission wages",
  折扣由店铺承担: "Discounts are paid by the store",
  "现金大费＋刷卡大费": "Cash + card service fees",
  客人以现金支付的大费: "Service fees paid in cash",
  客人以刷卡支付的大费: "Service fees paid by card",
  客人以现金支付的小费: "Tips paid in cash",
  客人以刷卡支付的小费: "Tips paid by card",
  "现金＋刷卡小费": "Cash + card tips",
  "实收服务费＋小费": "Collected service fees + tips",
  "主要项目工资＋加项工资": "Main-service wages + add-on wages",
  "大费工资＋小费": "Service-fee wages + tips",
  仅计算已结清的现金工资与现金小费: "Only settled cash wages and cash tips",
  员工小计: "Employee subtotals",
  "横向比较每位员工；点击金额查看该员工的逐笔组成。":
    "Compare employees horizontally; select an amount to view that employee's record-by-record breakdown.",
  单数: "Records",
  过去30天平均营业额: "Past 30 days avg. revenue",
  平均营业额: "Average revenue",
  所选范围暂无已日结日期: "No closed days in the selected range",
  "所选日期范围内，已日结日期的营业额平均值，沿用当前员工和记工筛选；礼卡支付的服务金额不重复计入。":
    "Average revenue for closed days in the selected date range, using the current employee and work-record filters; gift-card service payments are not counted twice.",
  "平均营业额 = 已日结日期的（折后大费业绩 − 礼物卡大费 + 卖卡实收）合计 ÷ 已日结天数。卖卡沿用当前筛选，小费不计入；空日结计零，无日结显示破折号。":
    "Average revenue = total (service performance after discounts − gift-card service payments + gift card receipts) on closed days ÷ closed day count. Gift card sales follow the current filters; tips are excluded. Empty closed days count as zero; no closed days show a dash.",
  总收入: "Total earnings",
  每日小计: "Daily subtotals",
  日期: "Date",
  星期: "Day",
  今日流水: "Daily turnover",
  总流水: "Total turnover",
  "按日期观察变化；今日流水为折后大费加礼物卡销售、减礼物卡核销支出，点击金额可查看当天组成。":
    "Review changes by date. Daily turnover is performance after discounts plus gift card sales minus gift card redemption expense; select an amount to view that day's breakdown.",
  "按营业日观察变化；今日流水为折后大费加礼物卡销售、减礼物卡核销支出，点击金额可查看当天组成。":
    "Review changes by business date. Daily turnover is performance after discounts plus gift card sales minus gift card redemption expense; select an amount to view that day's breakdown.",
  "折后大费＋礼物卡销售－礼物卡核销支出":
    "Performance after discounts + gift card sales − gift card redemption expense",
  "按营业日观察变化；点击金额查看当天的逐笔组成。":
    "Review changes by business date; select an amount to view that day's record-by-record breakdown.",
  实收服务费: "Service fees collected",
  累计余额: "Cumulative balances",
  "汇总员工累计应得、现金已取得和工资已支付，快速确认尚欠金额。":
    "Summarizes cumulative earnings, cash already received, and payroll already paid to show any amount still owed.",
  店主不进入工资结算: "Owners are excluded from payroll settlement",
  现金已取得: "Received in cash",
  工资已支付: "Payroll paid",
  尚欠: "Owed",
  超付: "Overpaid",
  一键全部结清: "Settle all",
  "现金结算只记录“未结清/已全部结清”，不记录部分提交，也不把员工应交现金与老板尚欠合并。":
    "Cash settlement records only Unsettled or Fully settled. It does not record partial handoffs or combine cash owed to the store with payroll owed to employees.",
  已全部结清: "Fully settled",
  未结清: "Unsettled",
  已结清: "Settled",
  待确认: "Pending confirmation",
  共收到现金: "Total cash received",
  现金对应工资: "Cash-allocated wages",
  实际取得工资: "Wages actually received",
  工资缺口: "Wage shortfall",
  员工应保留: "Employee keeps",
  应提交店铺: "Submit to store",
  "备注：": "Note:",
  "结算人：": "Settled by:",
  尚未结算: "Not settled",
  "结算时间：": "Settlement time:",
  请填写取消结清原因: "Enter a reason for reopening this settlement",
  "结算备注（可留空）": "Settlement note (optional)",
  取消结清: "Reopen settlement",
  标记全部结清: "Mark fully settled",
  "当日没有记工，无需现金结算。":
    "There are no records for this day, so no cash settlement is needed.",
  已日结: "Closed",
  发现日结异常: "Closing issues found",
  可以正常日结: "Ready to close",
  "仅提醒，不影响正常日结": "For awareness only; normal closing is available",
  检查通过: "Checks passed",
  请填写取消日结原因: "Enter a reason for reopening the day",
  取消日结: "Reopen day",
  确认日结: "Confirm closing",
  "强制日结会保留全部异常快照，请填写原因":
    "A forced closing retains every issue snapshot. Enter a reason.",
  强制日结: "Force closing",
  条记录: "records",
  查看第: "View #",
  全店日结合计: "Store closing totals",
  全店大费基数: "Store service-fee base",
  全店折扣总额: "Store discounts",
  全店折后大费业绩: "Store performance after discounts",
  全店小费总额: "Store tips",
  全店客人总付款: "Store customer payments",
  每位员工日结检查: "Employee closing checks",
  应得工资: "Wages earned",
  "这里只显示你自己的收入、应提交现金和刷卡分红，不会加载或展示全店及其他员工日结。":
    "Only your earnings, cash to submit, and card allocation are shown. Store-wide and other employees' closing data is neither loaded nor displayed.",
  "正在加载个人日结…": "Loading employee closing…",
  其他调整: "Other adjustment",
  "本次支付总额为负数，请二次确认并填写原因":
    "This payment total is negative. Confirm again and enter a reason.",
  新增工资结算: "Add payroll settlement",
  结算日期: "Settlement date",
  覆盖开始: "Period start",
  覆盖结束: "Period end",
  "大费工资（美元）": "Service-fee wages (USD)",
  "现金小费（美元）": "Cash tips (USD)",
  "刷卡小费（美元）": "Card tips (USD)",
  "其他调整（美元）": "Other adjustment (USD)",
  备注: "Note",
  保存工资结算: "Save payroll settlement",
  工资结算账本: "Payroll ledger",
  覆盖范围: "Covered period",
  调整: "Adjustment",
  本次总额: "Payment total",
  方式: "Method",
  最后修改: "Last changed",
  历史状态: "History status",
  结算后历史数据发生过修改: "Historical data changed after settlement",
  未发现后续修改: "No later changes found",
  "确认删除这条工资结算吗？余额会立即重新计算。":
    "Delete this payroll settlement? Balances will be recalculated immediately.",
  "删除原因（可留空）": "Deletion reason (optional)",
  "修改后支付总额为负数，请二次确认并填写原因":
    "The edited payment total is negative. Confirm again and enter a reason.",
  修改工资结算: "Edit payroll settlement",
  保存修改: "Save changes",
  项目数量: "Record count",
  "当前筛选范围内的有效记工单数，包含已确认和待结账记录。":
    "Valid work records in the current filters, including confirmed records and records awaiting payment.",
  "逐笔统计符合日期、员工、付款方式和金额类型筛选的未删除记工。":
    "Counts non-deleted records matching the date, employee, payment-method, and amount-type filters.",
  主要项目金额: "Main service amount",
  "每笔记工的主要服务项目金额合计，不包含额外项目。":
    "The main service amount on each record, excluding add-ons.",
  "主要项目金额 = Σ 每笔记工的主要项目金额。":
    "Main service amount = Σ main service amount on each record.",
  额外项目总额: "Add-on total",
  "当前范围内所有额外项目（加项）的金额合计。": "Total amount of all add-ons in the current range.",
  "额外项目总额 = Σ 每笔记工的全部额外项目金额。":
    "Add-on total = Σ all add-on amounts on each record.",
  "扣除任何折扣前的项目业绩，也是计算项目提成工资的基础。":
    "Service performance before discounts and the basis for commission wages.",
  "大费基数 = 主要项目金额 + 额外项目总额。":
    "Service-fee base = main service amount + add-on total.",
  "店铺在当前范围内承担的全部手动和自动折扣，不会降低员工提成工资。":
    "All manual and automatic discounts paid by the store in the current range; they do not reduce employee commission wages.",
  "折扣总额 = Σ 每笔记工的全部折扣金额。":
    "Total discounts = Σ all discount amounts on each record.",
  折后大费业绩: "Service performance after discounts",
  "应用店铺折扣后的项目业绩，用于查看店铺实际折后表现。":
    "Service performance after store discounts, showing the store's actual discounted performance.",
  "折后大费业绩 = 大费基数 − 折扣总额。":
    "Performance after discounts = service-fee base − total discounts.",
  "客人实际支付的大费，不包含任何小费；它可以与折后大费业绩不同。":
    "Service fees actually paid by customers, excluding tips. This may differ from performance after discounts.",
  "实收服务费 = 现金大费 + 刷卡大费。":
    "Service fees collected = cash service fees + card service fees.",
  "客人以现金方式实际支付的服务大费合计。": "Total service fees customers actually paid in cash.",
  "现金大费 = Σ 每笔记工已填写的现金大费。":
    "Cash service fees = Σ cash service fees entered on each record.",
  "客人以刷卡方式实际支付的服务大费合计。": "Total service fees customers actually paid by card.",
  "刷卡大费 = Σ 每笔记工已填写的刷卡大费。":
    "Card service fees = Σ card service fees entered on each record.",
  "客人以现金方式支付给员工的小费合计。": "Total tips customers paid employees in cash.",
  "现金小费 = Σ 每笔记工已填写的现金小费。": "Cash tips = Σ cash tips entered on each record.",
  "客人以刷卡方式支付给员工的小费合计。": "Total tips customers paid employees by card.",
  "刷卡小费 = Σ 每笔记工已填写的刷卡小费。": "Card tips = Σ card tips entered on each record.",
  "当前范围内客人支付的全部小费。": "All tips paid by customers in the current range.",
  "小费总额 = 现金小费 + 刷卡小费。": "Total tips = cash tips + card tips.",
  "客人实际支付的服务费与小费总和。": "Total service fees and tips actually paid by customers.",
  "客人总付款 = 实收服务费 + 小费总额。":
    "Total customer payment = service fees collected + total tips.",
  "员工从主要项目和额外项目中应得的提成工资，折扣不会降低该金额。":
    "Commission wages earned from main services and add-ons; discounts do not reduce this amount.",
  "大费工资 = Σ 每个项目分别按“项目金额 × 生效提成比例”四舍五入后的工资。":
    "Service-fee wages = Σ each service's rounded service amount × effective commission rate.",
  "员工在当前范围内应得的大费工资和小费合计。":
    "Service-fee wages and tips earned by employees in the current range.",
  "员工总收入 = 大费工资 + 现金小费 + 刷卡小费。":
    "Employee earnings = service-fee wages + cash tips + card tips.",
  已通过现金取得: "Received through cash",
  "已完成现金结算后，确认员工实际从现金中取得的工资和现金小费。未结清记录不计入。":
    "Wages and cash tips confirmed as actually received after cash settlement. Unsettled rows are excluded.",
  "已通过现金取得 = 已结清的实际现金大费工资 + 已结清的现金小费。":
    "Received through cash = settled cash service-fee wages actually received + settled cash tips.",
  先看关键结果: "Key results",
  "先回答今天做了多少、客人付了多少、店里做出多少业绩、员工应得多少。":
    "See how many services were performed, what customers paid, store performance, and employee earnings first.",
  项目与业绩: "Services and performance",
  "从项目原价、加项和折扣，逐步看到实际服务费表现。":
    "Follow main services, add-ons, and discounts to actual service-fee performance.",
  收款构成: "Payment breakdown",
  "把现金、刷卡、大费和小费分开，便于核对收款渠道。":
    "Separate cash, card, service fees, and tips to reconcile payment channels.",
  工资与现金结算: "Wages and cash settlement",
  "查看项目提成工资，以及员工已通过现金实际取得的部分。":
    "Review commission wages and the portion employees have actually received through cash.",
  "当前筛选范围内的折后项目业绩与礼物卡净流入合计，不包含小费。":
    "Performance after discounts plus net gift card inflow in the current filters; tips are excluded.",
  "总流水 = 折后大费业绩 + 礼物卡销售收入 − 礼物卡核销支出。":
    "Total turnover = performance after discounts + gift card sale income − gift card redemption expense.",
  店长总收入: "Owner worker income",
  "店长在当前筛选范围内亲自记工所得的大费工资和小费，不包含店铺经营收入。":
    "Service-fee wages and tips the owner earned from personally performed work in the current filters; store operating income is excluded.",
  "店长总收入 = 店长作为工人的大费工资 + 店长作为工人的全部小费。":
    "Owner worker income = the owner's service-fee wages + all tips from the owner's work.",
  经理总收入: "Manager worker income",
  "所有经理在当前筛选范围内亲自记工所得的大费工资和小费合计。":
    "Combined service-fee wages and tips earned by all managers from personally performed work in the current filters.",
  "经理总收入 = Σ 每位经理作为工人的大费工资与全部小费。":
    "Manager worker income = Σ each manager's service-fee wages and all tips from their work.",
  礼物卡收入: "Gift card net income",
  "当前筛选范围内卖出礼物卡的实际收款减去客人使用礼物卡的核销支出。":
    "Actual gift card sale receipts minus gift card redemption expense in the current filters.",
  "礼物卡收入 = 礼物卡销售收入 − 礼物卡核销支出。":
    "Gift card net income = gift card sale income − gift card redemption expense.",
  信用卡手续费: "Credit card fee",
  "当前筛选范围内记工产生的刷卡手续费；不包含礼物卡付款或卖卡刷卡收款。":
    "Card-processing fees from work records in the current filters; gift card payments and card receipts from gift card sales are excluded.",
  "信用卡手续费 = 未高亮记工刷卡金额 × 2.5% + 含刷卡付款的高亮记工数量 × $3。部分刷卡也按一笔计算。":
    "Credit card fee = non-highlighted card amount × 2.5% + highlighted work records containing a card payment × $3. A partial card payment still counts as one transaction.",
  "未高亮记工的刷卡大费与刷卡小费合计 × 2.5% + 含任意刷卡付款的高亮记工数量 × $3。礼物卡付款和卖卡刷卡不计入。":
    "Non-highlighted card service fees and card tips × 2.5% + highlighted work records containing any card payment × $3. Gift card payments and card receipts from gift card sales are excluded.",
  "店铺收入已包含卖卡实收减用卡金额（大费和小费）；加回店长和经理收入后扣除信用卡手续费。":
    "Store income already includes gift card sales minus service and tip redemptions; add owner and manager earnings, then subtract the credit card fee.",
  "总收入 = 店铺收入 + 店长总收入 + 经理总收入 − 信用卡手续费。":
    "Total income = store income + owner worker income + manager worker income − credit card fee.",
  "先看项目数量、折后业绩和包含礼物卡净收支的总流水。":
    "See item count, performance after discounts, and total turnover including net gift card activity.",
  店铺总结算: "Store settlement summary",
  "汇总店铺经营、店长与经理作为工人的收入、礼物卡净收支和信用卡手续费。":
    "Summarizes store operations, owner and manager income from their work, net gift card activity, and credit card fees.",
  店长作为工人的收入: "Owner income from work",
  所有经理作为工人的收入: "All managers' income from work",
  "礼物卡销售－礼物卡核销支出": "Gift card sales − gift card redemption expense",
  "普通刷卡 2.5%＋高亮刷卡每笔 $3":
    "2.5% for regular card payments + $3 per highlighted card transaction",
  "当前筛选范围内的折后大费业绩 + 礼物卡销售收入 − 礼物卡核销支出，不包含小费。":
    "Performance after discounts + gift card sale income − gift card redemption expense in the current filters; tips are excluded.",
  "店长作为工人亲自记工所得的大费工资 + 全部小费。":
    "Service-fee wages + all tips earned by the owner from personally performed work.",
  "所有经理作为工人亲自记工所得的大费工资与全部小费合计。":
    "Combined service-fee wages and all tips earned by managers from personally performed work.",
  "礼物卡销售收入 − 礼物卡核销支出。": "Gift card sale income − gift card redemption expense.",
  "店铺收入 + 店长总收入 + 经理总收入 − 信用卡手续费。":
    "Store income + owner worker income + manager worker income − credit card fee.",
  提成比例: "Commission rate",
  部分项目比例不同: "Some item rates differ",
  "提成比例显示员工当前设置。": "Commission rates show each employee's current setting.",
  "。金额保留到美分；提成比例显示员工当前设置。":
    ". Amounts retain cents; commission rates show each employee's current setting.",
  "月度汇总按自然月显示月度总流水、月度店铺收入、月度总收入和服务单数，支持切换月份和导出本月 CSV。月份操作行下方的“非高亮”“高亮”默认全选，至少选择一项；点击“查询”后刷新汇总、月度对比、均线和员工小计，明细与导出沿用已查询条件。本月统计到当前营业日，与前两个月相同日历日期范围比较（不超过各月月底）；历史月份比较三个完整自然月。每日最近30天平均营业额对照本月与上月，使用每个日期当日及此前29天内的已日结样本，包含月初之前的样本；未日结留空，空日结计零，并可查看具体金额和样本数。全店均线仅管理者可查看。月度指标对照独占整行，列出所选月及前两个月，并标明统计日期；不再显示员工收入对比面板。服务收款构成仅含现金、刷卡和礼物卡大费，不含小费或卖卡。员工小计保留在页面最下方，组成明细和短信发送沿用原有操作。汇总金额保留美分、包含未日结记工；员工收入不代表已发工资，总收入尚未扣除固定支出，指标表中的日均营业额按各自范围内已日结日期计算。上期为零或负数时不生成误导性的增长百分比；未结账和读取失败单独提示，真实零值仍显示金额。点击摘要卡片核对当月组成；财务口径可在页面下方展开。":
    "Monthly Summary shows monthly turnover, monthly store income, monthly total income, and service records, with a month picker and monthly CSV export. Non-highlighted and Highlighted checkboxes below the month toolbar both start selected; select at least one. Search refreshes totals, monthly comparisons, averages and employee subtotals. Details and export use the applied condition. The current month runs through the current business date and compares the same calendar dates in the preceding two months, capped at each month end. Historical selections compare three complete calendar months. Daily trailing 30-day average revenue compares the selected and previous months using each date and its preceding 29 calendar days, including samples before the month starts. Open days are gaps; empty closed days count as zero. Inspect a date for exact amounts and sample counts. Store-wide averages are available to managers only. The monthly comparison table spans the full width and shows the selected month and preceding two months with explicit date ranges. The employee earnings comparison panel is removed. Service payment shares include cash, card, and gift card service fees only, excluding tips and card sales. Employee subtotals remain at the bottom with existing detail and SMS controls. Summary amounts preserve cents and include open-day records. Earnings do not represent wages paid, total income is before operating expenses, and the table’s daily average uses closed dates within each period. Zero or negative prior values do not produce misleading growth percentages. Pending payments and load failures have separate messages; real zero values still show amounts. Select an overview card to inspect the month’s records; expand Financial definitions below for calculation details.",
  "每日小计位于经营分析的星期 × 小时热力图下方，跟随分析页所选日期与高光条件，保留日期、星期、今日流水和全店近30天平均参考，仍隐藏全部项目数、记工数、实收服务费、小费和客人总付款。星期平均营业额按星期从上到下排列，每组依次显示高光、非高光和全部三条横向柱；金额在右侧横向对齐，保留美分，无需左右滑动。点击星期，下方数据表自动列出三组逐日营业额。经营分析顶部以7天／30天日均营业额、30天平均日单量、30天总收入的本期数值为主，环比百分比缩小显示在下方，保留箭头，不另显示上涨／下降／持平文字；金额保留美分，单量和百分比保留一位小数。截止所选结束日期当日或之前最近的已日结日，比较连续两段7／30个自然日，不受所选起始日期截断，跟随高光筛选。仅统计已日结日期，空日结计零，日均除各期已日结天数；每卡保留两期日期，不显示已日结数量或样本差异提示。日单量为记工笔数，排除删除、占位和卖卡，不代表独立客人数。总收入已扣刷卡手续费，按整个窗口汇总后计算。上期无样本显示暂无可比数据，两期均零显示0%，零基期新增显示新增，其他零／负基期显示原因及绝对变化。主图区为平均营业额曲线和每日营业额日历，电脑按3:2并排，手机先曲线后日历。下方依次保留星期平均营业额、流水与收入柱状图、每日营业额趋势、按小时上工数量、每日记工数量、星期 × 小时热力图和每日小计，全部明细入口保留。星期平均与流水收入图在电脑上并排，以星期图高度为准；流水收入面板内上下滚动，保留全部周期和展开明细，可键盘聚焦。原每日趋势整行，手机按相同顺序单列自然展开。流水收入图默认每周，可选择每天／每月，周期从上到下排列，每组依次显示总流水、店铺收入与总收入三条横向柱，金额在右侧横向对齐，沿用上方日期和高光条件及每日小计的手续费前总收入口径；每周按周一至周日、每月按自然月，首尾只合计所选日期。平均曲线默认最近30天平均，可同时勾选全日期累计平均和最近7天平均，沿用上方日期与高光条件；全日期平均从所选起日累计到每天，7天／30天平均使用各自日历窗口的已日结样本。所有曲线平滑显示并固定在当前图表宽度内。平均营业额曲线的纵轴从已勾选曲线最低值到最高值，忽略未日结缺口，并标注最高值金额、日期和所属曲线；单值或全相等时保留必要的纵轴跨度。悬停、聚焦或点击日期时，同时显示当天营业额与已勾选均值；未日结显示破折号及未日结文字。日历在电脑上占主图区五分之二、手机单列；日期下显示所选条件的营业额，未日结显示破折号，空日结显示零；点击日期或小计金额可查看同一条件的当天明细。":
    "Daily subtotals appear below the weekday × hour heatmap in Business analytics and follow its selected dates and highlight filter, with the date, weekday, daily turnover and store-wide trailing 30-day average. All item count, work record count, service fees collected, tips and total customer payment remain hidden. Average revenue by weekday always compares highlighted, non-highlighted, and all records for the selected dates, independently of the highlight filter, using the same closed-day samples. Card sales are included in non-highlighted and all revenue only. Select a weekday to open its three-column daily revenue table. Every bar shows its amount or count, preserving cents, zeroes, and negative values. Weekdays run from top to bottom, each with three horizontal bars and amounts aligned on the right without rotation or horizontal scrolling. Other dense bar charts scroll within their own container. Business analytics leads with current values for 7/30-day average daily revenue, 30-day average daily service count, and 30-day total income. Percentage changes appear in smaller text below with arrows and no separate Up/Down/Unchanged line. Money retains cents; daily counts and percentages use one decimal. The cutoff is the latest closed date on or before the selected end. Compare adjacent 7/30-calendar-day windows, independent of the selected start and following the highlight filter. Only closed dates contribute; empty closings count as zero and daily averages divide by each period's closed-day count. Cards show both date ranges and omit closed-day counts and sample-difference notices. Service count means work records, excluding deleted/placeholder records and card sales, rather than unique customers. Total income is after card fees calculated over the entire window. No previous samples means comparison unavailable, both zero means 0%, positive activity from zero means New, and other zero/negative baselines show reasons and absolute changes. Average revenue curves and the daily revenue calendar form the main area in a 3:2 desktop layout, stacking curves first on mobile. Below, all weekday averages, turnover and income bars, daily revenue trend, hourly starts, daily service counts, the heatmap, daily subtotals, and detail views remain available. Weekday and income charts share a desktop row sized by the weekday panel. The income panel scrolls vertically and supports keyboard focus, retaining all periods and expanded details. The daily revenue trend spans the full width. Mobile keeps the same reading order with naturally expanded panels. The income chart defaults to weekly and supports daily or monthly grouping. Periods run from top to bottom, each showing total turnover, store income, and total income as three horizontal bars with amounts aligned on the right. It uses the same date and highlight filters and the pre-card-fee total income from daily subtotals. Weeks run Monday–Sunday and months are calendar months; edge periods include selected dates only. Average revenue curves default to a trailing 30-day average; cumulative and trailing 7-day averages can be shown together with the same date and highlight filters. The cumulative average runs from the selected start through each date; 7/30-day averages use closed days within their respective calendar windows. All curves are smooth and fit the chart width. Average revenue curves use the lowest and highest visible values as vertical bounds, ignore open-day gaps, and mark the maximum amount, date, and series. A single or constant value keeps a nonzero vertical span. Hovering, focusing, or selecting a date shows both actual daily revenue and the selected averages; open days show a dash and not-closed text. The calendar occupies two fifths of the main area on desktop and a single column on mobile. It displays filtered revenue below each date: open days show a dash and empty closed days show zero. Select a date or subtotal amount to view the daily details with the same filter.",
  "如果同一范围内又卖出一张实收 $95 的礼物卡，并有 $30 礼物卡核销，则总流水为 $175，礼物卡收入为 $65，店铺收入为 $103。如果这笔未高亮记工由店长完成，其刷卡金额为 $70、信用卡手续费为 $1.75，则店长总收入为 $92、经理总收入为 $0，店铺总结算的总收入为 $193.25。":
    "If the same range also has a gift card sold for $95 and $30 redeemed, total turnover is $175, gift card net income is $65, and store income is $103. If the owner performed this non-highlighted work record, its card amount is $70 and the credit card fee is $1.75, then owner worker income is $92, manager worker income is $0, and total income in the store settlement summary is $193.25.",
});

Object.assign(ENGLISH_TRANSLATIONS, {
  // Store data operations.
  数据操作: "Data operations",
  撤销: "Undo",
  撤销操作: "Undo operation",
  "操作历史已停止撤销，请在对应业务页面修正": "Correct this change from its business screen.",
  操作记录: "Operation entry",
  "撤销中…": "Undoing…",
  已撤销: "Undone",
  这条历史记录缺少完整撤销快照: "This historical entry has no complete undo snapshot.",
  "撤销记录用于保留历史，不能再次撤销":
    "Undo entries preserve history and cannot themselves be undone.",
  "店铺创建、删除或覆盖导入请使用店铺恢复与完整备份":
    "Use store recovery or a full backup for store creation, deletion or overwrite imports.",
  "账号关联与安全凭证不能恢复为旧状态，请在原设置中调整":
    "Account links and security credentials cannot be restored to an old state. Update them in their original settings.",
  已发送或已执行的外部消息无法撤回:
    "Messages already sent or executed externally cannot be recalled.",
  "消息发送任务请在发送队列中取消或重试，已发送的消息无法撤回":
    "Cancel or retry message jobs in the delivery queue. Sent messages cannot be recalled.",
  "相关数据已发生后续修改，请先撤销后续操作并刷新后重试":
    "Related data has changed. Undo later operations first, then refresh and retry.",
  "该营业日已经日结，请先取消日结再撤销操作":
    "This business day is closed. Reopen it before undoing the operation.",
  "结算关联的营业日已有后续操作，请先撤销后续操作":
    "The settlement's business day has later changes. Undo those operations first.",
  只有店主可以撤销涉及店主身份的操作: "Only the owner can undo changes involving the owner role.",
  "相关数据已有后续引用或修改，请先撤销后续操作并刷新后重试":
    "Related data has later references or changes. Undo later operations first, then refresh and retry.",
  找不到这条操作记录: "This operation entry was not found.",
  这条记录的数据结构不支持撤销: "This entry's data structure does not support undo.",
  操作历史: "Operation history",
  导入店铺数据: "Import store data",
  "导入或导出店铺数据，按时间、成员和操作查找变更记录。":
    "Import or export store data and find changes by date, member, and operation.",
  数据导入导出: "Data import and export",
  单店铺数据文件: "Single-store data file",
  导入与导出: "Import and export",
  导出数据: "Export data",
  "下载一个 JSON 文件，可在另一套部署中导入。":
    "Download one JSON file to import into another deployment.",
  导出内容: "Export content",
  脱敏演示数据: "Anonymized demo data",
  完整数据: "Full data",
  "替换姓名、电话、备注和身份标识；金额和日期保留真实值。":
    "Replace names, phones, notes, and identifiers; amounts and dates retain their real values.",
  "包含真实业务资料，请妥善保存完整备份。":
    "Contains real business information. Store the full backup securely.",
  下载数据文件: "Download data file",
  导入数据: "Import data",
  "导入会覆盖当前店铺的业务数据。其他成员需重新绑定账号，外部发送需重新配置。":
    "Import replaces this store’s business data. Other members must reclaim their accounts; external delivery must be configured again.",
  "选择 JSON 文件": "Select a JSON file",
  "支持完整或脱敏文件，最大 50 MiB。": "Accepts full or anonymized files, up to 50 MiB.",
  校验并预览: "Validate and preview",
  导入预览: "Import preview",
  确认覆盖当前店铺: "Confirm replacement of this store",
  来源店铺: "Source store",
  目标店铺: "Target store",
  文件类型: "File type",
  营业日期范围: "Business date range",
  没有营业记录: "No business records",
  查看各类记录数量: "View record counts",
  "预览有效期十分钟；店铺数据发生变化后需要重新校验。":
    "The preview expires after ten minutes. Validate again if store data changes.",
  下载覆盖前完整备份: "Download full recovery backup",
  "我已保存完整备份，并确认覆盖当前店铺":
    "I saved the full backup and confirm replacement of this store",
  输入目标店铺名称确认: "Type the target store name to confirm",
  确认覆盖导入: "Replace store data",
  "正在处理数据，请稍候…": "Processing data, please wait…",
  数据文件已准备下载: "The data file is ready to download",
  "导入预览已过期，请重新校验文件": "The import preview expired. Validate the file again.",
  "数据文件不能超过 50 MiB": "The data file must not exceed 50 MiB.",
  数据文件格式或版本不受支持: "The data file format or version is not supported.",
  成员档案: "Member profiles",
  项目价格档位: "Service price options",
  员工默认提成历史: "Employee default commission history",
  员工项目提成历史: "Employee service commission history",
  记工项目快照: "Work record service snapshots",
  记工加项快照: "Work record add-on snapshots",
  记工折扣快照: "Work record discount snapshots",
  付款明细: "Payment details",
  工资确认记录: "Payroll confirmations",
  支出规则历史: "Expense rule history",
  支出实际账单: "Actual expense bills",

  // Store management and audit.
  创建店铺: "Create store",
  修改店铺设置: "Edit store settings",
  转移店主: "Transfer ownership",
  删除店铺: "Delete store",
  申请加入店铺: "Request store access",
  批准加入申请: "Approve access request",
  批准并恢复成员: "Approve and reactivate member",
  拒绝加入申请: "Reject access request",
  创建待注册员工: "Create unregistered employee",
  员工账号自动关联: "Automatically link employee account",
  修改成员: "Edit member",
  成员离职或停用: "Deactivate member",
  恢复成员: "Reactivate member",
  初始化项目: "Initialize services",
  新增项目: "Add service",
  修改项目: "Edit service",
  删除项目: "Delete service",
  恢复项目: "Restore service",
  调整项目顺序: "Reorder services",
  修改员工默认提成: "Edit employee default commission",
  修改员工项目提成: "Edit employee service commission",
  上班打卡: "Clock in",
  下班打卡: "Clock out",
  自动结束旧班次: "Automatically end previous shift",
  加入今日表格: "Add to today's board",
  修改今日表格员工行: "Edit employee row on today's board",
  隐藏员工出勤行: "Hide employee attendance",
  恢复员工出勤行: "Restore employee attendance",
  重新显示今日表格员工行: "Show employee row on today's board",
  调整员工顺序: "Reorder employees",
  新增自定义项目记工: "Add custom-service record",
  确认付款: "Confirm payment",
  恢复记工: "Restore work record",
  结清现金: "Settle cash",
  一键结清现金: "Settle all cash",
  取消现金结清: "Reopen cash settlement",
  修改记工后自动取消现金结清: "Reopen cash settlement after record edit",
  日结记录: "Daily closing",
  恢复工资结算: "Restore payroll settlement",
  "确认并执行 AI 预览": "Confirm and run AI preview",
  店铺: "Store",
  店铺成员: "Store member",
  加入申请: "Access request",
  员工提成规则: "Employee commission rule",
  上下班记录: "Shift",
  营业日表格: "Business-day board",
  员工表格行: "Employee board row",
  "AI 变更预览": "AI change preview",
  "正在加载管理设置…": "Loading store settings…",
  成员管理: "Members",
  项目与提成: "Services and commissions",
  记工回收站: "Record recycle bin",
  审计记录: "Audit log",
  店铺信息: "Store information",
  项目说明: "Service information",
  "· 你的身份：": "· Your role:",
  管理页面: "Management page",
  软删除记录: "Deleted records",
  "恢复后会重新计入主表和财务；若该营业日已日结，请先到财务页面取消日结。":
    "Restored records return to the board and financial totals. If the business date is closed, reopen it from Finance first.",
  "目前没有已删除的记工记录。": "There are no deleted work records.",
  "主要、额外和折扣项目在“店铺设置 → 项目与提成”中分开维护。页面默认显示紧凑摘要，需要时点击“修改”展开单项；新增表单从每个分类标题处单独打开。额外项目在桌面上把名称、简称、金额、时间、默认提成和启用状态排成一条横栏，手机上自动换行。每一类都能独立新增。按住项目名称左侧的手柄上下拖动，松手即保存同类项目的新顺序。也可聚焦手柄后按上下方向键，或使用上移、下移按钮。店长还可以在基础店铺设置中开启周一至周四自动折扣，设置折前大费门槛和固定减免额度；也可单独设置礼物卡“满多少、折扣百分比”。卖卡会保存当时的折扣快照。记工自动折扣与其他折扣一起降低店铺折后业绩，但不会减少员工大费工资。记工详情中的“移除”只为当前记录停用自动折扣，后续编辑不会自动加回；需要时可在同一位置恢复。系统依次寻找：员工对该项目的专属提成 → 员工默认提成 → 项目默认提成 → 全店默认提成。保存员工默认或项目专属提成后，系统会重算未日结的当前营业日记工；已日结和历史营业日继续保留原快照。":
    "Main services, add-ons, and discounts are managed separately in Store settings → Services and commissions. The page shows compact summaries by default; select Edit to expand one item, and open each category's add form from its heading. On desktop, add-on name, short name, amount, duration, default commission, and enabled state stay in one row; mobile stacks them automatically. Add items within each category. Hold the handle to the left of an item name, drag it up or down and release to save its new position. You can also focus the handle and press Up or Down, or use the Move up and Move down buttons. Owners can enable a Monday–Thursday automatic discount with a service-fee threshold and fixed amount, and separately set a gift-card threshold and discount percentage. Gift card sales keep the discount snapshot from the sale. Work-record discounts reduce store performance after discounts but never employee service-fee wages. Remove in record details disables the automatic discount only for that record and it can be restored there. Commission resolves employee-service override → employee default → service default → store default. Current open-day records are recalculated after employee commission changes; closed and historical dates keep their snapshots.",
  自动折扣应用门槛: "Automatic-discount threshold",
  自动折扣额度: "Automatic-discount amount",
  全店默认提成: "Store default commission",
  基础资料: "Basic information",
  营业中: "Active",
  营业日截止: "Business-day cutoff",
  当前店主: "Current owner",
  "提成优先顺序：员工项目专属比例 → 员工默认比例 → 项目默认比例 → 全店默认比例。保存员工提成后会重算未日结的当前营业日；已日结和历史记工继续使用原快照。":
    "Commission priority: employee-service override → employee default → service default → store default. Saving an employee commission recalculates the current open business day; closed and historical records keep their original snapshots.",
  "按记工所属营业日判断；非高亮记工达到折前大费门槛后自动添加。":
    "Evaluated from the record's business date and added to non-highlighted records when pre-discount service fees reach the threshold.",
  开启: "Enabled",
  "大费满多少（美元）": "Service-fee threshold (USD)",
  "例如 100": "Example: 100",
  "自动折扣额度（美元）": "Automatic discount (USD)",
  "例如 10": "Example: 10",
  "自动折扣和普通折扣一起计入折扣总额，由店铺承担；员工大费工资仍按折扣前的项目和加项金额计算。":
    "Automatic and regular discounts are included in total discounts and paid by the store. Employee service-fee wages still use pre-discount service and add-on amounts.",
  "✓ 店铺设置已保存": "✓ Store settings saved",
  "✓ 成员资料与默认提成已保存": "✓ Member details and default commission saved",
  "✓ 成员资料与默认提成已保存，今日记工小结已同步":
    "✓ Member details and default commission saved; today's record totals are updated",
  保存店铺设置: "Save store settings",
  仅店主: "Owner only",
  店主转移与删除店铺: "Ownership transfer and store deletion",
  "转移后你会变为经理，新店主获得全部店主权限。删除店铺会让所有成员立即无法进入，但历史数据不会物理删除。":
    "After a transfer, you become a manager and the new owner receives all owner permissions. Deleting a store immediately removes member access but does not physically delete historical data.",
  选择新店主: "Select new owner",
  "确认把店主身份转移给所选成员吗？": "Transfer ownership to the selected member?",
  转移店主身份: "Transfer ownership",
  请填写删除店铺原因: "Enter a reason for deleting the store",
  快速建档: "Quick setup",
  创建新员工: "Create employee",
  "只需填写名字。员工以后注册账号并用相同名字加入本店时，系统会自动关联这份资料和已有记工。":
    "Only a name is required. When the employee later registers and joins with the same name, this profile and its existing records are linked automatically.",
  员工名字: "Employee name",
  创建员工: "Create employee",
  待处理: "Pending",
  "目前没有待审批的加入申请。": "There are no access requests awaiting approval.",
  "账号姓名：": "Account name:",
  批准为员工: "Approve as employee",
  "拒绝备注（可留空）": "Rejection note (optional)",
  拒绝: "Reject",
  权限与记工: "Permissions and records",
  成员列表: "Members",
  店主身份只能通过店主转移流程修改: "Owner status can only be changed through ownership transfer",
  员工默认提成: "Employee default commission",
  在职: "Active",
  "已离职/停用": "Inactive",
  已关联账号: "Account linked",
  等待注册: "Awaiting registration",
  参与记工: "Participates in services",
  不参与记工: "Does not perform services",
  店内显示名: "In-store display name",
  "员工默认提成（%）": "Employee default commission (%)",
  留空则继续向下匹配: "Blank continues to the next rule",
  保存成员资料: "Save member",
  保存默认提成: "Save default commission",
  项目专属提成: "Service-specific commission",
  请填写离职或停用原因: "Enter a reason for deactivation",
  "离职/停用": "Deactivate",
  恢复为在职成员: "Reactivate member",
  "店主资料和身份需通过店主转移流程修改。":
    "Owner details and role must be changed through ownership transfer.",
  的项目专属提成: " service-specific commission",
  "留空比例会清除该项目专属规则，并继续使用下一层规则。":
    "Leaving the rate blank clears this service-specific rule and continues to the next rule.",
  选择主要或额外项目: "Select a main service or add-on",
  "主要：": "Main:",
  "额外：": "Add-on:",
  "比例 %，留空为清除": "Rate %; blank clears",
  保存规则: "Save rule",
  "正在读取历史…": "Loading history…",
  "暂无生效中的项目专属规则。": "There are no active service-specific rules.",
  已删除项目: "Deleted service",
  价格与规则: "Prices and rules",
  项目目录: "Service catalog",
  "先看每项摘要，需要修改时再展开；新增表单按分类打开，页面更清楚。上移、下移的顺序也会用于今日记工和详情选择框。":
    "Review each summary first and expand only the item you need to edit. Add forms open by category, and the reorder controls also determine the order used in today's records and detail selectors.",
  "一个项目可维护多组时长与价格；快速记工默认选择首个启用项目，显示所选项目的时长。":
    "A service can have multiple duration and price options. Quick entry defaults to the first enabled service and shows its durations.",
  "常用加项集中维护；金额、时间和默认提成在编辑时保持紧凑横排。":
    "Manage common add-ons together. Amount, duration, and default commission stay in one compact editing row.",
  "可设置固定金额或百分比折扣；折扣由店铺承担，不会降低员工项目提成。":
    "Set a fixed-amount or percentage discount. The store covers discounts, so they do not reduce employee service commission.",
  "每类项目都可独立上移、下移；此顺序也会用于今日记工和详情选择框。新增窗口位于对应分类底部。":
    "Each category can be reordered independently. This order is also used by today's records and detail selectors. Add new items at the bottom of each category.",
  "还没有主要项目。": "There are no main services.",
  "还没有额外项目。": "There are no add-ons.",
  "还没有折扣项目。": "There are no discounts.",
  独立维护: "Managed separately",
  项目金额: "Service amount",
  项目默认提成: "Service default commission",
  新增: "Add",
  收起新增: "Close add form",
  "＋ 新增主要项目": "+ Add main service",
  "＋ 新增额外项目": "+ Add add-on",
  "＋ 新增折扣项目": "+ Add discount",
  新增主要项目: "Add main service",
  新增额外项目: "Add add-on",
  新增折扣项目: "Add discount",
  主要项目名称: "Main service name",
  主要项目简称: "Main service short name",
  主要项目默认提成: "Main service default commission",
  额外项目简称: "Add-on short name",
  额外项目默认提成: "Add-on default commission",
  折扣项目名称: "Discount name",
  折扣项目简称: "Discount short name",
  折扣项目金额: "Discount amount",
  折扣类型: "Discount type",
  固定金额: "Fixed amount",
  按百分比: "Percentage",
  "折扣比例（%）": "Discount rate (%)",
  "比例（%）": "Rate (%)",
  名称: "Name",
  简称: "Short name",
  记工卡片上显示: "Shown on record cards",
  "例如 Body Massage": "e.g. Body Massage",
  填写名称: "Enter a name",
  "折扣金额（美元）": "Discount amount (USD)",
  "时间（分钟）": "Duration (minutes)",
  "默认提成（%）": "Default commission (%)",
  不增加时长: "No added duration",
  启用: "Enabled",
  "项目全名，例如 Body Massage": "Full service name, e.g. Body Massage",
  "价格（美元）": "Price (USD)",
  额外项目分钟: "Add-on minutes",
  "分钟（可留空）": "Minutes (optional)",
  "默认提成 %（可留空）": "Default commission % (optional)",
  "分钟 ·": "minutes ·",
  无项目默认提成: "No service default commission",
  "已删除，可恢复": "Deleted; can be restored",
  "默认提成 %": "Default commission %",
  请填写删除项目原因: "Enter a reason for deleting the service",
  不可篡改的操作历史: "Tamper-resistant operation history",
  开始营业日: "Starting business date",
  结束营业日: "Ending business date",
  操作类型: "Action type",
  全部操作: "All actions",
  对象类型: "Entity type",
  全部对象: "All entities",
  全部成员: "All members",
  记: "Log",
  其他系统操作: "Other system action",
  "对象：": "Entity:",
  其他对象: "Other entity",
  "· 记录编号": "· Record ID",
  修改前: "Before",
  修改后: "After",
  "没有符合条件的审计记录。": "No audit entries match these filters.",
  "正在读取审计记录…": "Loading audit log…",
});

Object.assign(ENGLISH_TRANSLATIONS, {
  // AI assistant.
  修改记工: "Edit record",
  按最新提成重算当日记工: "Recalculate today's record with the latest commission",
  删除记工: "Delete record",
  "记工 AI 助手": "Work-record AI assistant",
  "告诉我想新增、修改或删除哪条记工。我会先展示预览，只有你确认后才写入。":
    "Tell me which record to add, edit, or delete. I will show a preview first and will only save it after you confirm.",
  "告诉我想新增、修改或删除哪条记工。我会先展示完整预览，只有你确认后才写入。":
    "Tell me which record to add, edit, or delete. I will show the full preview first and will only save it after you confirm.",
  "说出员工、项目、时间和金额…": "Enter the employee, service, time, and amount…",
  "给 Amy 记一单 60分": "Add a 60-minute record for Amy",
  "修改今天 3 点那单备注": "Edit the note on today's 3:00 record",
  删除一条重复记工: "Delete a duplicate record",
  "财务 AI 助手": "Finance AI assistant",
  "可以问我今天、本月或最近几天的大费、小费、员工收入、现金结算和老板尚欠。":
    "Ask about service fees, tips, employee earnings, cash settlement, and payroll owed for today, this month, or recent days.",
  "可以问我今天、本月或最近几天的大费、小费、员工收入、现金结算和老板尚欠。所有数字都由后端财务引擎计算。":
    "Ask about service fees, tips, employee earnings, cash settlement, and payroll owed for today, this month, or recent days. Every number is calculated by the server-side finance engine.",
  "询问日期、员工和金额口径…": "Ask about dates, employees, and amount definitions…",
  "今天全店大费和小费是多少？": "What are the store's service fees and tips today?",
  "最近 7 天刷卡小费": "Card tips for the last 7 days",
  "本月老板尚欠多少？": "How much payroll is still owed this month?",
  员工: "Employee",
  付款: "Payment",
  过期: "expires",
  尚未写入: "Not saved",
  确认执行: "Confirm and apply",
  放弃: "Discard",
  确认后才会修改记工: "Records change only after confirmation",
  财务数据只读: "Financial data is read-only",
  "关闭 AI 助手": "Close AI assistant",
  你: "You",
  助: "AI",
  "当前使用安全降级模式。": "Safe fallback mode is currently active.",
  "当前使用安全降级模式；配置 MiniMax 后可理解更复杂的表达。":
    "Safe fallback mode is active. Configure MiniMax to understand more complex requests.",
  "正在核对权限和数据…": "Checking permissions and data…",
  "处理中…": "Processing…",
  "正在保存记工…": "Saving work record…",
  "这条记工正在保存，请稍候再试": "This record is being saved. Please try again shortly.",
  "这条记工正在保存或同步，请稍候再试":
    "This record is being saved or synchronized. Please try again shortly.",
  请先等待当天记工的保存结果确认:
    "Wait for this day's pending saves to be confirmed before closing.",
  发送: "Send",
  记工助手: "Work assistant",
  财务助手: "Finance assistant",
  "AI 助手": "AI assistant",
  "先预览再执行 · 财务只读": "Preview before applying · Finance is read-only",
  "AI 助手类型": "AI assistant type",
  可以这样说: "Try asking",
  "AI 无权跳过预览；删除必须明确原因并二次确认。":
    "AI cannot skip the preview. Deletions require an explicit reason and a second confirmation.",
  "AI 不自行计算，也不能修改日结、现金或工资结算。":
    "AI does not calculate totals itself and cannot modify daily closings, cash settlements, or payroll settlements.",
  记工助手对话: "Work assistant conversation",
  财务助手对话: "Finance assistant conversation",
  "给 AI 助手的消息": "Message to the AI assistant",
  "当前浏览器不支持录音，请使用文字输入或手机键盘听写":
    "This browser does not support recording. Type your request or use phone keyboard dictation.",
  "无法启动录音，请使用文字输入或手机键盘听写":
    "Recording could not start. Type your request or use phone keyboard dictation.",
  "没有听清录音，请重试或使用文字输入": "No speech was recognized. Try again or type your request.",
  "有一段录音未转写，请检查输入框并补录":
    "Part of the recording was not transcribed. Review the draft and record the missing part again.",
  "录音已中断，请检查输入框后重试": "Recording was interrupted. Review the draft and try again.",
  "没有获得麦克风权限，请在浏览器设置中允许后重试":
    "Microphone permission was not granted. Allow it in browser settings and try again.",
  "正在打开 AI 助手…": "Opening AI assistant…",
  "暂时无法打开 AI 助手": "Unable to open the AI assistant",
  "给我记 60分，现金大费100，刷卡小费20":
    "Add a 60-minute record for me: $100 cash service fee and $20 card tip",
  "把 Amy 今天 3 点那单备注改成老客":
    "Change the note on Amy's 3:00 record today to returning customer",
  "删除 Amy 今天的 60分，原因是重复录入":
    "Delete Amy's 60-minute record today because it is a duplicate",
  "最近 7 天 Amy 的刷卡小费": "Amy's card tips for the last 7 days",
  "今天还有谁的现金没有结清？": "Whose cash is still unsettled today?",
  "本月老板尚欠员工多少钱？": "How much payroll is still owed to employees this month?",
  "我已整理成结构化预览。请核对员工、项目、时间和金额，确认后才会写入。":
    "I prepared a structured preview. Check the employee, service, time, and amounts; it will only be saved after you confirm.",
  "已确认并写入。": "Confirmed and saved.",
  "已确认并写入，今日记工表会自动同步。":
    "Confirmed and saved. Today's board will sync automatically.",
  "已放弃，没有修改数据。": "Discarded. No data was changed.",
  "已放弃，没有修改任何记工。": "Discarded. No records were changed.",

  // Employee closing and exported image.
  "图片生成失败，请重试": "Image generation failed. Try again.",
  复制分享链接: "Copy share link",
  "正在生成链接…": "Creating link…",
  "分享链接已复制，任何持有链接的人均可查看，有效期 14 天。":
    "Share link copied. Anyone with the link can view it for 14 days.",
  "分享内容（链接 14 天有效）": "Share message (link valid for 14 days)",
  "自动复制失败，请选中下方分享内容手动复制。":
    "Automatic copy failed. Select the share message below and copy it manually.",
  当前设备无法生成图片: "This device cannot generate the image",
  个人记录已完整: "Employee records are complete",
  已确认收入公式: "Confirmed earnings formula",
  已确认收入: "Confirmed earnings",
  待结账记工暂不计入: "Payment-pending records are excluded",
  现金大费工资: "Cash service-fee wages",
  "刷卡／礼物卡大费工资": "Card/gift-card service-fee wages",
  非现金大费工资: "Non-cash service-fee wages",
  非现金小费: "Non-cash tips",
  小费工资: "Tip earnings",
  合计: "Total",
  "员工大费（折前）": "Employee service fee (pre-discount)",
  大费实收: "Service fee paid",
  "员工大费显示折扣前金额；实收付款拆分仅供核对。":
    "Employee service fees use the pre-discount amount; payment splits are secondary details.",
  全部记工: "All records",
  逐笔记工: "Work records",
  "每笔分别列出客人的大费和小费付款。":
    "Each record lists the customer's service-fee and tip payments.",
  本单收入: "Record earnings",
  "这个营业日还没有记工。": "There are no work records for this business day.",
  "员工需要交给店铺的现金，不属于工资收入。":
    "Cash the employee submits to the store; it is not wage income.",
  "含现金大费的已确认项目，折前大费基数 × 40%":
    "40% of the pre-discount base for confirmed records containing cash service fees",
  现金大费分红: "Cash service-fee share",
  现金小费分红: "Cash tip share",
  刷卡大费分红: "Card service-fee share",
  刷卡小费分红: "Card tip share",
  今日总收入: "Today's total earnings",
  "已确认收入分配 · 按现金／刷卡拆分": "Confirmed earnings · Cash/card breakdown",
  应提交现金: "Cash to submit",
  待核对: "Review needed",
  待结账记录: "Records awaiting payment",
  小费尚未确认: "Tips not confirmed",
  实收大费与折后大费不一致: "Collected service fees differ from performance after discounts",
  手动改价提醒: "Manual price reminders",
  未填写结束时间: "Missing end time",
  "Massage note · 数据以系统保存的营业日快照为准":
    "Massage note · Based on the saved business-day snapshot",
  个人日结图片: "Employee closing image",
  "已打开系统分享菜单；请选择“存储图像”保存到相册":
    "The system share menu is open. Choose Save Image to save it to Photos.",
  "当前浏览器不支持直接写入相册，已下载 PNG 图片":
    "This browser cannot save directly to Photos. The PNG was downloaded.",
  "系统分享不可用，已改为下载 PNG 图片":
    "System sharing is unavailable. The PNG was downloaded instead.",
  "图片包含全部逐笔记工；手机可通过系统分享菜单保存到相册。":
    "The image includes every work record. On a phone, use the system share menu to save it to Photos.",
  已确认收入分配: "Confirmed earnings breakdown",
  "按现金／刷卡拆分，待结账记录暂不计入":
    "Split by cash/card; records awaiting payment are excluded",
  现金付款对应的大费工资: "Service-fee wages allocated to cash",
  已确认现金小费: "Confirmed cash tips",
  刷卡付款对应的大费工资: "Service-fee wages allocated to card",
  已确认刷卡小费: "Confirmed card tips",
  收入基础: "Earnings basis",
  "主要项目＋加项": "Main services + add-ons",
  全部项目提成合计: "Total commission across all services",
  现金交接: "Cash handoff",
  "这笔金额是员工需要交给店铺的现金，不属于收入分红。":
    "This is cash the employee needs to give the store. It is separate from the earnings breakdown.",
  "所有含现金大费的已确认项目，按折前大费基数 × 40%":
    "40% of the pre-discount service-fee base for confirmed records that include cash service fees",
  个人日结待核对项目: "Employee closing items to review",
  请先核对: "Review first",
  "✓ 当前个人记录没有待结账或异常提示":
    "✓ This employee has no payment-pending records or warnings",
  "正在生成…": "Generating…",
  重新生成图片: "Regenerate image",
  生成日结图片: "Generate closing image",
  "保存到相册 / 分享": "Save to Photos / Share",
  "图片比例与当前设备屏幕一致；手机可通过系统分享菜单保存到相册。":
    "The image matches this device's screen ratio. On a phone, use the system share menu to save it to Photos.",
  "正在核对个人日结…": "Checking employee closing…",
  预览将在: "Preview expires at",
  的个人日结: "'s employee closing",
  支付方式: "Payment method",
  "使用帮助｜Massage note": "Help | Massage note",
  按摩店记工与财务管理系统: "Massage work-record and finance management",
  "登录 · Massage note": "Sign in · Massage note",
  "我的 · Massage note": "Profile · Massage note",
  删除工资结算: "Delete payroll settlement",
  人在职: "active",
  项启用: "enabled",
  移除第: "Remove #",
  个价格: " price",
  "· 店铺代码": "· Store code",
  "· 营业日截止": "· Business-day cutoff",
  自定义额外项目: "Custom add-on",
  自定义折扣: "Custom discount",
  主要项目提成: "Main service commission",
  "分钟 · $": "minutes · $",
  "已隐藏员工 ·": "Hidden employees ·",
  "请求失败，请稍后重试": "Request failed. Try again later.",
  "操作失败，请稍后重试": "Operation failed. Try again later.",
});

Object.assign(ENGLISH_TRANSLATIONS, {
  // Help page.
  "Massage note的记工、金额、结算和权限说明":
    "Guide to records, amounts, settlements, and permissions in Massage note",
  实际收到大费: "Service fees actually received",
  "主要项目金额 + 所有额外项目金额。它是未扣折扣前的项目业绩，也是提成计算的基础。":
    "Main service amount + all add-on amounts. This is service performance before discounts and the basis for commission calculations.",
  "大费基数 − 折扣总额。它表示应用折扣后的项目业绩，最低为 0。":
    "Service-fee base − total discounts. This is service performance after discounts, with a minimum of zero.",
  "现金大费 + 刷卡大费。它来自实际付款，可与折后大费业绩不同；系统会醒目标出差额。":
    "Cash service fees + card service fees. This comes from actual payments and may differ from performance after discounts; the app highlights any difference.",
  "现金小费 + 刷卡小费。小费不参与项目提成。":
    "Cash tips + card tips. Tips are not part of service commission.",
  "实际收到大费 + 小费总额。": "Service fees actually received + total tips.",
  "每个项目或额外项目金额 × 该项最终提成比例，逐项按美分四舍五入后相加。":
    "Each main service or add-on amount × its effective commission rate, rounded to cents per item and then added together.",
  "大费工资 + 小费总额。": "Service-fee wages + total tips.",
  员工手中现金: "Cash held by employee",
  "现金大费 + 现金小费。": "Cash service fees + cash tips.",
  "当日应交 / 应补": "Submit to store / Store reimburses",
  "员工手中现金 − 分配到现金部分的工资。正数表示员工应交店里，负数表示店里应补员工。":
    "Cash held by employee − wages allocated to cash. A positive amount means the employee submits cash to the store; a negative amount means the store reimburses the employee.",
  老板尚欠: "Payroll still owed",
  "累计员工总收入 − 员工已通过现金保留获得的工资 − 工资结算账本净支付。最低显示为 0；多付部分单独显示。":
    "Cumulative employee earnings − wages already retained through cash − net payroll-ledger payments. The displayed amount has a minimum of zero; overpayments are shown separately.",
  "这里说明最常用的操作、金额口径和安全规则。所有财务金额都由服务器按整数美分计算；一般页面以整美元便于浏览，工资结算按美分精确显示，均不改变账本原始值。":
    "This guide covers common actions, amount definitions, and safety rules. The server calculates every financial amount in integer cents; most pages use whole dollars for scanning, while payroll settlement keeps exact cents. Neither changes ledger values.",
  当天记工: "Recording today's work",
  "在员工行点“快速记工”。": "Select Quick record on the employee row.",
  "先选择记工模式并调整开始时间，再选择项目和时长保存。正常排工、占位、不算排工、高亮标记只能选择一种，每次打开默认正常排工。项目默认选中店铺设置中的第一个启用项目，时长随项目切换；保存时关联所选项目及其价格。非占位模式也可点击与“关闭”同排的“详细记工”带入选择打开完整表单，关闭表单不会生成记录。":
    "Choose one record mode and adjust the start time, then select a service and duration to save. Normal rotation, Placeholder, Exclude from rotation and Highlight are mutually exclusive; every opening defaults to Normal rotation. The first enabled service in Store settings is selected by default, and durations follow that service. Outside Placeholder mode, Detailed entry beside Close carries the selection into the full form; closing it creates no record.",
  "点选时长保存后即可开工，记录会显示“待结账”；同一员工可以继续新增其他待结账项目。":
    "Click a duration to save and begin the service. The record shows Pending, and the same employee can have additional payment-pending services.",
  "客人付款后打开详情，现金大费和刷卡大费至少填一项；现金小费和刷卡小费都可以留空，系统按 0 计算并结算。":
    "After the customer pays, open the details and enter at least one cash or card service-fee amount. Both tip fields may be blank; the app treats them as zero and allows settlement.",
  "详细记工和记工详情切换项目时，会优先保留当前时长并更新对应价格；只有新项目没有该时长档位时，才改选 60 分钟或第一档。时长不变时保留开始和结束时间。打开已有记录仍保留原时长。记工详情的结束时间会按开始时间和当前项目总时长自动计算；更改分钟数或加项使总时长变化时，从开始时间重新计算，不会累计偏移。结束时间也可手动修改，系统会按当前总时长反算开始时间。时间和 AM/PM 的联动不会改变服务日期；日期只能手动选择。若结束时间早于开始时间，请先纠正时间再保存。店长和经理可在“店铺设置”中为同一个项目维护多个时长价格，无需重复创建项目。当天的有效成员都能帮助任何员工新增或纠正当天记录。历史营业日只能由店主或经理在取消日结后修改。":
    "When switching services in detailed entry or record details, the current duration is retained and the matching price updates. Only if the new service has no matching duration does it fall back to 60 minutes or its first option. When duration stays the same, start and end times are preserved. Opening an existing record preserves its saved duration. The end time is calculated from the start time and the current total service duration. Changing minutes or add-ons so the total duration changes recalculates from the start time without accumulating offsets. You can also edit the end time to calculate the start time from the current total duration. Time and AM/PM changes do not change the service date; select the date explicitly. If the end time is earlier than the start time, correct the times before saving. Owners and managers can maintain multiple duration and price options for one service in Store settings without duplicating services. Active members may add or correct same-day records for any employee. Only owners and managers may edit a past business date after reopening it.",
  工作状态与今日表格: "Work status and today's board",
  "参与记工的员工若还不在当天表格，点击今日页顶部“上班”即可把自己加入；页面不提供“下班”按钮。":
    "A participating employee who is not yet on today's board can select Clock in at the top of Today to add themselves. There is no Clock out button.",
  "店长或经理也可以用“加入今日”安排当天参与记工的员工。":
    "An owner or manager can also use Add to today to place participating employees on the board.",
  "姓名左侧的状态灯用灰色表示已下班或正常日结，绿色表示空闲，黄色表示正在上工，红色表示实收金额不符或日结后仍有应结现金。上工时显示最晚预计下工时间。":
    "The employee status symbol is gray for off duty or a clean close, green for available, yellow for active service, and red for a payment mismatch or cash still due after closing. Active service shows the latest estimated end time.",
  "红色折扣标记用“off5”“off10”这样的紧凑格式显示这笔记工的折扣总额；多项手动或自动折扣会合并计算。":
    "The red discount badge uses a compact format such as off5 or off10 for the record's total discount. Multiple manual and automatic discounts are combined.",
  "有加项的记工不在卡片底部显示文字，右上角会显示绿色“＋”小标志。":
    "Records with add-ons no longer show a text row at the bottom of the card; a small green + badge appears at the upper right.",
  "今日总结显示大费总额、小费总额、折扣总额和店铺收入；店铺收入按“大费－折扣＋小费－员工应得”计算。":
    "Today's summary shows gross service fees, tips, discounts, and store income. Store income = service fees − discounts + tips − employee earnings.",
  "“上班”或“加入今日”只影响当天表格，不会删除成员或改变历史记工。":
    "Clock in and Add to today affect only that day's board; they never delete members or change historical records.",
  "隐藏员工后，店长或经理可在页面上方的“已隐藏员工”管理区直接恢复；即使当天已经日结也能调整显示，记工和财务不会改变。":
    "After hiding an employee, an owner or manager can restore them from Hidden employees at the top of the page. Visibility may be changed even after the day is closed, without changing records or finances.",
  "员工可在今日页面选择过去营业日查看自己的记工；历史页面只显示本人资料并且不能修改。":
    "Employees can select a past business date on Today to view their own records. Past pages show only that employee's data and are read-only.",
  "员工页面不显示全店经营汇总；今日可查看同事记工，但每行的大费、小费和应得小结只显示本人。":
    "Store-wide operating totals are hidden from employees. Employees may view coworkers' records for today, but service fees, tips, and earnings totals are shown only on their own row.",
  "上移下移排序、隐藏和记工变化会同步到其他已登录设备。":
    "Reordering, visibility changes, and record changes sync to other signed-in devices.",
  "断网时不要重复提交；页面会保留已编辑草稿，联网后再保存。":
    "Do not submit repeatedly while offline. Keep the edited draft open and save after reconnecting.",
  日结与现金: "Daily closing and cash",
  "店长和经理在今日记工和历史记工页面都能点击“日结”。检查通过时直接完成日结，有记工异常时前往财务日结页核对。":
    "Owners and managers can close a day from current or historical work records. If checks pass, the day closes immediately. Review work record issues in Finance.",
  "已经日结的日期会在记工页面显示“取消日结”按钮；填写原因并取消后即可修改该日记工。":
    "A closed date shows Reopen day on the record page. Enter a reason and reopen it before editing that day's records.",
  "普通员工待结现金大于 0 时，手动日结会询问是否强制日结，自动日结则跳过当天。店长、经理和待结为 0 的员工免检查。待付款等记工异常仍可在财务日结页逐笔核对。":
    "When an employee has cash due, manual closing asks whether to force the close and automatic closing skips the day. Owners, managers, and employees with no cash due are exempt. Review pending payments and other work record issues individually in Finance.",
  "手动改价只作为提醒并保留逐笔查看入口，不影响直接确认日结。":
    "Manual prices are reminders with record links and do not prevent a normal closing.",
  "因记工异常强制日结时需要填写原因。现金弹窗的确认及日结异常均保留在快照和审计中。":
    "Forcing a close with work record issues requires a reason. Cash confirmation and closing issues are recorded in the snapshot and audit log.",
  "每位员工可从今日员工行或财务页查看自己的个人日结；其中“应提交现金”按所有含现金大费的已确认项目折前大费基数合计 × 40% 计算，不减折扣，也不按实际收到的现金大费计算。":
    "Each employee can view their employee closing from their Today row or Finance. Cash to submit is 40% of the combined pre-discount service-fee base for all confirmed records containing cash service fees. Discounts and the actual cash service-fee amount do not change this calculation.",
  "个人日结页面、生成图片和短信图片使用同一模板：顶部显示已确认总收入，按现金和刷卡＋礼卡列出大费工资与小费，下面按时间排列两列记工卡；待结账记工不计入汇总。":
    "The employee closing page, generated image, and message image use one template: confirmed earnings at the top, service wages and tips grouped by cash and card + gift card, followed by two columns of work cards in time order. Payment-pending records are excluded from totals.",
  "记工卡分别显示折前大费、实收付款拆分、小费与本笔收入，金额保留美分；现金无框、刷卡加框、礼卡带文字，混合付款分别标明，保留高亮、折扣和加项。只显示本人员工记录，未知与零金额不同。":
    "Work cards show the pre-discount service price, actual payment breakdown, tips, and earnings with cents. Cash is plain, card payments are outlined, and gift cards are labelled. Mixed payments, highlights, discounts, and add-ons remain visible. Only this employee's records are shown; unconfirmed values differ from zero.",
  "大费为折前金额 · 方框表示含刷卡":
    "Service fee is before discounts · boxes indicate card payment",
  方框表示含刷卡: "Box indicates card payment",
  含刷卡付款: "Includes card payment",
  "个人日结图片会包含全部逐笔记工；记录较多时自动生成长图，手机可通过系统分享菜单保存到相册。":
    "The employee closing image includes every work record and becomes a long image when needed. On phones, use the system share menu to save it to Photos.",
  "个人日结在今日总收入旁集中显示四项已确认收入分配：现金大费分红按现金付款比例拆分工资，刷卡大费分红承接其余未通过现金分配的工资（包括免费项目工资），现金／刷卡小费分红分别汇总对应小费；四项相加等于已确认记工的大费工资与小费。":
    "Employee closing shows four confirmed earnings allocations beside today's total earnings. The cash service-fee share follows the cash-payment ratio; the card service-fee share receives all remaining wages not allocated to cash, including wages for free services. Cash and card tip shares total their matching tips. Together, the four values equal service-fee wages and tips from confirmed records.",
  "员工看不到全店或他人的日结信息；个人日结按收入概览、收入基础和现金交接分层，不显示记工单数、折后大费或折扣金额。":
    "Employees cannot see store-wide or other employees' closing information. Employee closing is organized into earnings overview, earnings basis, and cash handoff, and does not show record count, performance after discounts, or discount amounts.",
  "个人日结可按当前设备屏幕生成 PNG；手机使用系统分享菜单保存到相册，不支持文件分享的浏览器会下载图片。":
    "Employee closing can generate a PNG matching the current device's screen. On phones, use the system share menu to save it to Photos; browsers without file sharing download the image.",
  "现金结算合入财务页“日结”的员工检查表，只显示当天有记工的员工；可逐人或一键结清，现金金额、备注、结算人和时间通过“现金明细”展开查看。":
    "Cash settlement is part of the employee check table in Finance → Daily closing. Only employees with work records appear. Settle individually or all at once; expand Cash details for amounts, notes, the operator, and settlement time.",
  "取消日结会保留员工的现金结清状态。修改相关记工后，受影响的现金结算需要重新核对。":
    "Reopening a day preserves employee cash settlements. Review affected cash settlements after editing related work records.",
  这个营业日已经日结: "This business date is already closed",
  这个营业日当前没有有效日结: "There is no active closing for this business date",
  日结完成: "Daily closing completed",
  "已取消日结，可以继续修改记工": "The day is reopened and its records can now be edited",
  "工资支付使用独立账本，不会改写原始记工。":
    "Payroll payments use a separate ledger and never rewrite original work records.",
  "可记录部分支付、负调整和备注。":
    "The ledger supports partial payments, negative adjustments, and notes.",
  "店主本人参与服务时会显示经营核算收入，但不会形成“老板欠自己”的工资。":
    "When an owner performs services, their earnings appear for operating analysis but never create payroll owed to themselves.",
  "删除工资账本记录属于软删除，可在管理权限下恢复并留有审计。":
    "Deleting a payroll-ledger entry is a soft deletion. Authorized managers can restore it, and the audit history remains.",
  金额与总额怎么计算: "How amounts and totals are calculated",
  "财务汇总先显示关键结果，再分为项目与业绩、收款构成、工资与现金结算。筛选范围可选择仅查看高亮记工、排除高亮记工或查看所有记工，汇总、组成明细和 CSV 导出会使用同一筛选口径。卡片右上角的圆形“！”可查看对应词条解释和计算方法；电脑可悬停或聚焦，手机可点击。点击卡片会打开独立组成明细，可在明细内左右滑动。":
    "The financial summary starts with key results, then groups service performance, payment composition, and payroll and cash settlement. The filter can show only highlighted records, exclude highlighted records, or show all records; summary totals, detail composition, and CSV exports use the same filter. Use the round ! on a card to see its definition and formula by hovering or focusing on desktop, or tapping on mobile. Select a card to open a separate detail view that scrolls horizontally.",
  "财务汇总先显示关键结果，再分为项目与业绩、收款构成、工资与现金结算。卡片右上角的圆形“！”可查看对应词条解释和计算方法；电脑可悬停或聚焦，手机可点击。点击卡片会打开独立组成明细，可在明细内左右滑动。":
    "The financial summary shows key results first, followed by Services and performance, Payment breakdown, and Wages and cash settlement. Use the circular ! at a card's upper right to view its definition and calculation; hover or focus on desktop, or tap on mobile. Selecting the card opens a separate breakdown that scrolls horizontally.",
  例子: "Example",
  "主要项目 $100，额外项目 $20，折扣 $10，现金大费 $60，刷卡大费 $50，刷卡小费 $20，提成均为 60%。":
    "Main service $100, add-on $20, discount $10, cash service fees $60, card service fees $50, card tip $20, with 60% commission on each service.",
  "大费基数 = $120；折后大费业绩 = $110；实际收到大费 = $110；小费 = $20；客人总付款 = $130；大费工资 = $72；员工总收入 = $92。":
    "Service-fee base = $120; performance after discounts = $110; service fees actually received = $110; tips = $20; total customer payment = $130; service-fee wages = $72; employee earnings = $92.",
  创建员工与注册关联: "Creating employees and linking registrations",
  "店长或经理在“店铺设置 → 成员管理”只填写名字，就能先创建员工并开始记工，不需要姓氏或手机号。":
    "An owner or manager can create an employee in Store settings → Members with only a name and begin recording work immediately; no last name or phone number is required.",
  "未注册账号的成员会显示“等待注册”。": "Members without an account show Awaiting registration.",
  "员工以后注册账号时，把“名”填写成店里已有的员工名字，再用 6 位店铺代码加入，系统会自动关联原来的记工、提成和财务历史。":
    "When the employee later registers, they should enter the existing in-store name as First name and join with the 6-digit store code. The app automatically links their existing records, commissions, and financial history.",
  "自动关联比较的是账号注册资料中的名字，不能靠在加入表单里输入别人的名字冒领。":
    "Automatic linking compares the registered account's first name; entering someone else's name in the join form cannot claim their profile.",
  "项目、折扣与提成": "Services, discounts, and commissions",
  "主要、额外和折扣项目在“店铺设置 → 项目与提成”中分开维护，每一类都能独立新增、上移或下移。店长还可以在基础店铺设置中开启周一至周四自动折扣，设置折前大费门槛和固定减免额度。自动折扣与其他折扣一起降低店铺折后业绩，但不会减少员工大费工资。记工详情中的“移除”只为当前记录停用自动折扣，后续编辑不会自动加回；需要时可在同一位置恢复。系统依次寻找：员工对该项目的专属提成 → 员工默认提成 → 项目默认提成 → 全店默认提成。保存员工默认或项目专属提成后，系统会重算未日结的当前营业日记工；已日结和历史营业日继续保留原快照。":
    "Main services, add-ons, and discounts are managed separately in Store settings → Services and commissions, and each category can add and reorder its own items. Owners can also enable a Monday–Thursday automatic discount with a pre-discount service-fee threshold and fixed discount amount. Automatic and other discounts reduce the store's performance after discounts but never employee service-fee wages. Remove in record details disables the automatic discount only for that record and later edits do not add it back; it can be restored in the same place. Commission is resolved in this order: employee-service override → employee default → service default → store default. Saving an employee default or service-specific commission recalculates records in the current open business day; closed and historical business days keep their original snapshots.",
  "记工助手只生成结构化预览，必须由你确认才会写入；财务助手只读取后端统计，不能修改日结、现金或工资账本。模型未配置时，手动记工、财务和简单中文新增仍可使用。":
    "The work assistant only creates a structured preview and writes only after your confirmation. The finance assistant only reads server-side statistics and cannot change daily closings, cash settlements, or payroll. Manual records and finance remain available without a configured model; the fallback parser supports simple Chinese additions.",
  "记工助手只生成结构化预览，必须由你确认才会写入；财务助手只读取后端统计，不能修改日结、现金或工资账本。模型未配置时，手动记工、财务和简单中英文新增仍可使用。":
    "The work assistant only creates a structured preview and writes only after your confirmation. The finance assistant only reads server-side statistics and cannot change daily closings, cash settlements, or payroll. Manual records and finance remain available without a configured model; the fallback parser supports simple additions in Chinese and English.",
  "店铺助手支持文字和最长 60 秒的语音输入。说话停顿时，识别出的文字会陆续追加到输入框，发送前可编辑。记工、财务和助手页面共享当前店铺的聊天。明确的日常记工和排班可直接保存，结算、删除和权限变更先确认。":
    "The store assistant accepts text and voice recordings of up to 60 seconds. As you pause, recognized text appears in the draft, where you can edit it before sending. Work, finance, and the assistant page share the current store conversation. Clear routine work and schedule changes save directly. Settlements, deletion, and permission changes require confirmation.",
  角色权限: "Role permissions",
  "店主和经理管理项目、成员、全店日结与结算；经理不能转移店主或删除店铺。员工能查看和协助修改当天全员记工，但今日页的全店汇总会隐藏；过去营业日、历史财务和个人日结都只看自己，也不能执行或取消全店日结。":
    "Owners and managers manage services, members, store closings, and settlements. Managers cannot transfer ownership or delete the store. Employees can view and help edit same-day records for all employees, but store-wide Today totals are hidden. Past business dates, historical finance, and employee closing are limited to their own data, and they cannot close or reopen a store day.",
  遇到冲突或错误: "Conflicts and errors",
  "“记录刚被别人修改”表示系统阻止了旧页面覆盖新数据，请重新加载后核对。“营业日已日结”需要管理者先取消日结。若页面持续失败，请把错误旁的请求编号交给维护人员。":
    "Record changed by someone else means the app prevented an older page from overwriting newer data; reload and review it. Business date closed requires an owner or manager to reopen the day. If a page keeps failing, give the request ID shown with the error to support.",
});

Object.assign(ENGLISH_TRANSLATIONS, {
  // Gift-card sales and gift-card payments.
  礼物卡: "Gift card",
  跑客记录: "Lost customers",
  "记工页礼物卡与跑客在宽屏并排，手机单列；宽屏仅一栏有记录时该栏占主要宽度，两栏都有记录或都为空时各占一半。保存和删除提示 3 秒后消失。每条可设置客人数（默认 1 位），填写时间和可选备注（最多 500 字符）；点击 Walk-in 可标记直接到店，保存后卡片右上角显示步行图标。点击记录可以修改人数、时间、备注、切换 Walk-in 或删除；已日结记录只读并保留图标。经营分析的每日记工数量图会在记工柱上方叠加跑客数量，没有跑客时不显示；跑客不影响收入、工资和结算。":
    "Gift card sales and lost customers sit side by side on wide screens and stack on phones. On wide screens, when only one has records, it takes most of the width; when both have records or both are empty, each takes half. Save and delete notices disappear after 3 seconds. Each record has an editable customer count (default 1), a time and an optional note (up to 500 characters). Select Walk-in to mark customers who arrived without an appointment; after saving, a walking icon appears in the top-right corner of the card. Select a record to edit its count, time or note, toggle Walk-in, or delete it. Closed business days are read-only and retain the icon. Daily service counts in Business analytics show lost customers stacked above service records only when present. Lost customers do not affect revenue, wages, or settlements.",
  礼物卡销售: "Gift card sales",
  店铺礼物卡销售: "Store gift card sales",
  店铺项目: "Store item",
  "卖卡金额由现金＋刷卡自动计算，全部计入店铺收入，不参与员工分成。":
    "The sale amount is calculated from cash and card payments. It is all store income and is not shared with employees.",
  "先输入礼物卡面值，系统按售出时的折扣规则计算应付；实际收款计入店铺收入，不参与员工分成。":
    "Enter the gift card face value first. The app calculates the amount due using the sale-time discount rule; the amount collected is store income and is not shared with employees.",
  序列号: "Serial number",
  面值: "Face value",
  实收: "Collected",
  应收: "Due",
  实际收入: "Actual income",
  "操作人 · ": "Operator · ",
  "这个营业日还没有卖出礼物卡。": "No gift cards have been sold on this business date.",
  记录卖卡: "Record sale",
  礼物卡记工: "Gift card sale",
  修改卖卡记录: "Edit gift card sale",
  记录卖出的礼物卡: "Record a sold gift card",
  礼物卡序列号: "Gift card serial number",
  礼物卡序列号或用户名: "Gift card serial number or username",
  请填写礼物卡序列号或用户名: "Enter a gift card serial number or username",
  "四位数字自动识别为序列号，其他内容识别为用户名。":
    "Exactly four digits are recognized as a serial number; all other entries are usernames.",
  "默认使用系统建议号码，也可填写其他四位序列号或用户名。多人同时使用默认号码时，以保存后的号码为准。":
    "Use the suggested number, another four-digit serial number or a username. When several people use the suggestion, use the number shown after saving.",
  自动号码已用完: "Automatic numbers exhausted",
  "自动号码已用完，可填写未使用的四位序列号或用户名。":
    "Automatic numbers are exhausted. Enter an unused four-digit serial number or a username.",
  "礼物卡销售和使用均自动识别：恰好四位数字按序列号记录，其他内容按用户名记录，保留前导零。用户名无需系统账号或已有销售记录；同一用户名可多次购买，台账按用户名展示购买及使用。":
    "Gift card sales and usage detect the identifier automatically: exactly four digits are a serial number; everything else is a username. Leading zeros are retained. Usernames need no system account or prior sale; repeat purchases are allowed and grouped with usage in the ledger.",
  网上卖卡: "Online sale",
  "网上卖卡 · 用户名": "Online sale · Username",
  "网上卖卡 · 按用户名记录": "Online gift cards · By username",
  实体卡: "Physical cards",
  "实体卡 · 按序列号记录": "Physical gift cards · By serial number",
  "序列号 / 用户名": "Serial number / Username",
  用户名: "Username",
  使用用户名: "Use username",
  请填写用户名: "Enter the username",
  "礼物卡序列号／用户名": "Gift card serial / username",
  "序列号／用户名": "Serial / username",
  按序列号或用户名自动排序: "Sorted by serial number or username",
  购买记录: "Purchase records",
  "用户名可以是数字，直接记录，无需在系统中注册；同一用户名可多次购买。":
    "Usernames may be numeric. Record any username without registration; repeat purchases are allowed.",
  "用户名可以是数字，直接记录使用，无需已有账号或卖卡记录。":
    "Usernames may be numeric. Record usage without an existing account or sale.",
  "使用记录来自普通记账中的礼物卡付款；实体卡与网上卖卡在同一台账分区展示，网上卖卡按用户名归组。":
    "Usage comes from gift card payments in work records. Physical cards and online sales have separate sections in one ledger; online sales are grouped by username.",
  "默认使用系统建议号码；也可以直接修改为自定义号码，保存时会检查同店重复。多人同时使用默认号码时，以保存后的号码为准。":
    "The suggested serial number is used by default. You can edit it to a custom number; the app checks for duplicates in this store when saving. If multiple people use the default at once, use the number shown after saving.",
  "礼物卡总金额（美元）": "Gift card face value (USD)",
  礼物卡总金额: "Gift card face value",
  自动折扣: "Automatic discount",
  本单无折扣: "No discount for this sale",
  折后应付金额: "Amount due after discount",
  请先输入礼物卡总金额: "Enter the gift card face value first",
  "现金付款（美元）": "Cash payment (USD)",
  "刷卡付款（美元）": "Card payment (USD)",
  操作人: "Operator",
  请选择员工: "Select an employee",
  "礼物卡金额（自动计算）": "Gift card amount (calculated automatically)",
  请检查付款金额: "Check the payment amounts",
  保存卖卡记录: "Save gift card sale",
  现金金额: "Cash amount",
  刷卡金额: "Card amount",
  请填写礼物卡序列号: "Enter the gift card serial number",
  请选择操作人: "Select an operator",
  "付款总额必须大于 0": "The total payment must be greater than 0",
  "实际收款与折后应付金额不一致，是否按实际收款保存？":
    "Actual payment differs from the amount due after discount. Save the actual payment?",
  "礼物卡付款总额必须大于 0": "Gift card payment total must be greater than 0",
  礼物卡销售记录已更新: "Gift card sale updated",
  "礼物卡销售已记录，金额全部计入店铺收入":
    "Gift card sale recorded; the full amount is included in store income",
  "确认删除这条礼物卡销售记录吗？店铺收入会同步更新。":
    "Delete this gift card sale? Store income will be updated immediately.",
  礼物卡销售记录已删除: "Gift card sale deleted",
  礼物卡大费: "Gift card service fees",
  礼物卡小费: "Gift card tips",
  "客人使用礼物卡实际支付的服务大费合计。": "Total service fees customers paid with gift cards.",
  "礼物卡大费 = Σ 每笔记工已填写的礼物卡大费。":
    "Gift card service fees = Σ gift card service fees entered on each record.",
  "客人使用礼物卡支付给员工的小费合计。": "Total tips customers paid employees with gift cards.",
  "礼物卡小费 = Σ 每笔记工已填写的礼物卡小费。":
    "Gift card tips = Σ gift card tips entered on each record.",
  "把现金、刷卡、礼物卡、大费和小费分开，便于核对收款渠道。":
    "Separate cash, card, gift card, service fees, and tips to reconcile each payment channel.",
  客人以礼物卡支付的大费: "Service fees paid with a gift card",
  客人以礼物卡支付的小费: "Tips paid with a gift card",
  使用礼物卡付款: "Pay with a gift card",
  接手分成: "Handoff split",
  "期初现金加现金大费、卖卡现金和店内暂存小费，扣除已发现金工资和钱匣实付分成。":
    "Opening cash plus service cash, gift card sales in cash, and tips held by the store, less cash wages and handoff splits paid from the drawer.",
  分给谁: "Recipient",
  请选择收款员工: "Select a recipient",
  "分成实付金额（美元）": "Cash split paid (USD)",
  实付后扣店内现金余额及实付日总收入:
    "Deducts from the store cash balance and total income on the payment date",
  实付后扣本单员工现金收入: "Deducts from the employee’s cash earnings for this record",
  确认客人付款后才可登记接手分成: "Confirm the customer payment before recording a handoff split",
  请选择另一位员工收取分成: "Select another employee to receive the split",
  "分成金额必须大于 0": "The split must be greater than zero",
  分成收款人不能是分出人: "The payer and recipient must be different",
  分成金额不能超过分出人本单的现金收入:
    "The split exceeds the payer’s cash earnings for this record",
  "修改所属人员时，请同时更正或清除接手分成":
    "Correct or clear the handoff split when changing the assigned employee",
  "分成实付日已经日结，请先取消该日的日结": "Reopen the business day when the split was paid",
  收到接手分成: "Handoff split received",
  付出接手分成: "Handoff split paid",
  钱匣代付接手分成: "Handoff split paid from drawer",
  接手分成已付: "Handoff split already paid",
  已保存的收款员工: "Saved recipient",
  "礼物卡大费（美元）": "Gift card service fees (USD)",
  "礼物卡小费（美元）": "Gift card tips (USD)",
  "可填 0": "0 is allowed",
  "现金、刷卡和礼物卡大费至少填一项。各类小费可以留空，系统会按 0 处理。":
    "Enter at least one cash, card, or gift-card service-fee amount. Tip fields may be blank and will be treated as 0.",
  使用礼物卡时必须填写序列号: "Enter a serial number when using a gift card",
  "使用礼物卡时，大费或小费金额必须大于 0":
    "When using a gift card, its service-fee or tip amount must be greater than 0",
  "现金、刷卡和礼物卡大费至少填写一项；免费服务请填写 0":
    "Enter at least one cash, card, or gift-card service-fee amount; enter 0 for a free service",
  "现金＋刷卡＋礼物卡大费": "Cash + card + gift card service fees",
  "现金＋刷卡＋礼物卡小费": "Cash + card + gift card tips",
  "实收服务费 = 现金大费 + 刷卡大费 + 礼物卡大费。":
    "Service fees collected = cash service fees + card service fees + gift card service fees.",
  "小费总额 = 现金小费 + 刷卡小费 + 礼物卡小费。":
    "Total tips = cash tips + card tips + gift card tips.",
  "员工总收入 = 大费工资 + 现金小费 + 刷卡小费 + 礼物卡小费。":
    "Employee earnings = service-fee wages + cash tips + card tips + gift card tips.",
  "含礼物卡销售，不参与员工分成": "Includes gift card sales; excluded from employee sharing",
  "刷卡／礼物卡大费分红": "Card / gift card service-fee share",
  "刷卡／礼物卡小费分红": "Card / gift card tip share",
  "刷卡／礼物卡小费": "Card / gift card tips",
  "刷卡／礼物卡小费（美元）": "Card / gift card tips (USD)",
  非现金付款对应的大费工资: "Service-fee wages from non-cash payments",
  已确认非现金小费: "Confirmed non-cash tips",
  "按现金／非现金拆分，待结账记录暂不计入":
    "Split into cash and non-cash; records awaiting payment are excluded",
  "这里只显示你自己的收入、应提交现金和非现金分红，不会加载或展示全店及其他员工日结。":
    "Only your earnings, cash to submit, and non-cash allocation are shown. Store-wide and other employees' closing data is neither loaded nor displayed.",
  "大费总额－折扣总额＋小费总额－员工应得＋礼物卡销售":
    "Gross service fees − discounts + tips − employee earnings + gift card sales",
  业务回收站: "Recovery",
  新增礼物卡销售: "Created gift card sale",
  修改礼物卡销售: "Edited gift card sale",
  删除礼物卡销售: "Deleted gift card sale",
  恢复礼物卡销售: "Restored gift card sale",
  礼物卡销售回收站: "Gift card sales recovery",
  "恢复后会重新计入对应营业日的店铺收入；若该营业日已日结，请先到财务页面取消日结。":
    "Restoring adds the sale back to store income for its business date. Reopen the day in Finance first if it has been closed.",
  "目前没有已删除的礼物卡销售记录。": "There are no deleted gift card sales.",
  金额: "Amount",
  已售礼物卡: "Gift cards sold",
  售出总额: "Total sales",
  已登记使用: "Recorded usage",
  下一张序列号: "Next serial number",
  礼物卡台账: "Gift card ledger",
  排序依据: "Sort by",
  升序: "Ascending",
  降序: "Descending",
  按序列号自动排序: "Automatically sorted by serial number",
  "使用记录来自普通记账中的礼物卡付款，可在同一张卡下保留多条记录。":
    "Usage comes from gift-card payments in regular records. One card can keep multiple usage entries.",
  售出日: "Sale date",
  礼物卡面值: "Gift card face value",
  实际收款: "Amount collected",
  售出人: "Sold by",
  付款方式: "Payment method",
  使用记录: "Usage history",
  暂无使用记录: "No usage yet",
  付款时间未记录: "Payment time unavailable",
  "还没有售出礼物卡。第一张卡会从序列号 1001 开始。":
    "No gift cards have been sold. The first serial number will be 1001.",
  礼物卡自动折扣: "Gift card automatic discount",
  "卖卡达到面值门槛后，自动按比例计算折扣和客人应付金额。":
    "When a gift card reaches the face-value threshold, calculate the discount and customer amount due automatically.",
  "礼物卡满多少（美元）": "Gift card threshold (USD)",
  "自动折扣（%）": "Automatic discount (%)",
  礼物卡自动折扣门槛: "Gift card discount threshold",
  "例如设置“满 $100、折扣 5%”，录入 $100 面值礼物卡时，系统会要求现金和刷卡合计为 $95。历史记录保留售出时的折扣规则快照。":
    "For example, with a $100 threshold and 5% discount, a $100 gift card requires $95 in cash and card payments. Historical sales keep the discount-rule snapshot from the sale.",
  "所有员工下方固定显示“礼物卡销售”；默认显示店铺下一张四位序列号，可直接改填其他四位序列号或用户名。四位序列号会检查同店重复，再按店铺折扣计算应付；现金与刷卡实收合计可以不同，保存时提醒并允许确认继续，页面不显示差异标记。":
    "Gift card sales appears below all employees. The next four-digit serial number is suggested; enter another four-digit serial number or a username directly. Serial numbers are checked for store duplicates, then the store discount determines the amount due. Actual receipts may differ, with confirmation when saving and no separate difference indicator.",
  "卖卡实际收款全部计入店铺收入，不参与员工分成；礼物卡销售现金不会计入任何员工的现金结算。财务页“礼物卡”标签可查看销售资料及同卡多条使用记录。":
    "The amount actually collected is store income and is not shared with employees. Cash from a gift card sale is excluded from employee cash settlement. Use the Gift card tab in Finance to view sales and multiple usage entries for each card.",
  "今日总结显示大费总额、小费总额、折扣总额、礼物卡销售和店铺收入；店铺收入按“大费－折扣＋小费－员工应得＋礼物卡销售实际收款”计算。":
    "Today's summary shows gross service fees, tips, discounts, gift card sales, and store income. Store income = service fees − discounts + tips − employee earnings + actual gift card sale receipts.",
  "在今日页日历选择日期后会立即切换，不需要再点查看；员工查看历史时只显示本人资料并且不能修改。":
    "Selecting a date in the Today calendar switches immediately with no extra View action. Employees see only their own read-only data on historical dates.",
  "主要、额外和折扣项目在“店铺设置 → 项目与提成”中分开维护，每一类都能独立新增、上移或下移。店长还可以在基础店铺设置中开启周一至周四自动折扣，设置折前大费门槛和固定减免额度；也可单独设置礼物卡“满多少、折扣百分比”。卖卡会保存当时的折扣快照。记工自动折扣与其他折扣一起降低店铺折后业绩，但不会减少员工大费工资。记工详情中的“移除”只为当前记录停用自动折扣，后续编辑不会自动加回；需要时可在同一位置恢复。系统依次寻找：员工对该项目的专属提成 → 员工默认提成 → 项目默认提成 → 全店默认提成。保存员工默认或项目专属提成后，系统会重算未日结的当前营业日记工；已日结和历史营业日继续保留原快照。":
    "Main services, add-ons, and discounts are managed separately in Store settings → Services and commissions, and each category can add and reorder its own items. Owners can enable a Monday–Thursday automatic discount with a service-fee threshold and fixed amount, and separately set a gift-card threshold and discount percentage. Gift card sales keep the discount snapshot from the sale. Work-record discounts reduce store performance after discounts but never employee service-fee wages. Remove in record details disables the automatic discount only for that record and it can be restored there. Commission resolves employee-service override → employee default → service default → store default. Current open-day records are recalculated after employee commission changes; closed and historical dates keep their snapshots.",
  删除时间: "Deleted at",
  删除原因: "Deletion reason",
  恢复卖卡记录: "Restore sale",

  // Help text for gift cards.
  "现金大费 + 刷卡大费 + 礼物卡大费。它来自实际付款，可与折后大费业绩不同；系统会醒目标出差额。":
    "Cash service fees + card service fees + gift card service fees. This comes from actual payments and may differ from performance after discounts; the app highlights any difference.",
  "现金小费 + 刷卡小费 + 礼物卡小费。小费不参与项目提成。":
    "Cash tips + card tips + gift card tips. Tips are not included in service commission.",
  "客人付款后打开详情，现金、刷卡和礼物卡大费至少填一项；各类小费可以留空，系统按 0 计算并结算。":
    "After the customer pays, open the details and enter at least one cash, card, or gift-card service-fee amount. Tip fields may be blank and will be treated as 0.",
  "客人付款后打开详情，现金、刷卡和礼物卡大费至少填一项；各类小费可以留空，系统按 0 计算。":
    "After the customer pays, open the details and enter at least one cash, card, or gift-card service-fee amount. Tip fields may be blank and will be treated as 0.",
  "详细记工带入快速记工所选项目，有 60 分钟档位时默认选中，否则选第一档；项目也可清空，实收全为 0 或空白时可直接保存待结账，有实收时须先选择项目。点击“保存”或按 Enter 保存，备注框内 Enter 仍为换行。已结账记录实收清零后也会转回待结账；礼物卡有实收时仍确认付款。":
    "Detailed entry carries the quick-entry service, defaulting to 60 minutes when available or its first option. You may clear the service and save zero or blank receipts as pending; positive receipts require a service. Click Save or press Enter; Enter in notes adds a line break. Clearing a paid record returns it to pending; positive gift card receipts still confirm payment.",
  "客人使用礼物卡时勾选“使用礼物卡付款”，直接填写序列号或用户名：四位数字是序列号，其他内容是用户名，无需切换；再把礼物卡支付的大费和小费分别录入。":
    "When a customer uses a gift card, select Pay with a gift card and enter the identifier directly. Exactly four digits mean a serial number; everything else is a username. No mode selection is needed. Enter the service fee and tip amounts separately.",
  "所有员工下方固定显示“礼物卡销售”；填写序列号、现金、刷卡和操作人后，礼物卡金额由现金与刷卡付款总额自动计算。":
    "Gift card sales always appears below all employees. Enter the serial number, cash, card, and operator; the gift card amount is calculated from the two payment amounts.",
  "卖卡金额全部计入店铺收入，不参与员工分成；礼物卡销售现金不会计入任何员工的现金结算。":
    "The full sale amount is store income and is not shared with employees. Cash from a gift card sale is not included in any employee cash settlement.",
  "今日总结显示大费总额、小费总额、折扣总额、礼物卡销售和店铺收入；店铺收入按“大费－折扣＋小费－员工应得＋礼物卡销售”计算。":
    "Today's summary shows gross service fees, tips, discounts, gift card sales, and store income. Store income = service fees − discounts + tips − employee earnings + gift card sales.",
  "个人日结在今日总收入旁集中显示四项已确认收入分配：现金大费分红按现金付款比例拆分工资，非现金大费分红承接其余未通过现金分配的工资（包括刷卡、礼物卡和免费项目工资），现金／非现金小费分红分别汇总对应小费；四项相加等于已确认记工的大费工资与小费。":
    "Employee closing shows four confirmed allocations beside today's earnings. The cash service-fee share follows the cash payment ratio; the non-cash share receives the remaining wages, including card, gift-card, and free-service wages. Cash and non-cash tips are grouped separately. Together, all four equal confirmed service-fee wages and tips.",
});

Object.assign(ENGLISH_TRANSLATIONS, {
  // Gift-card accounting in finance summaries.
  全部项目数量: "All item count",
  "当前筛选范围内的有效记工和礼物卡销售总数量。":
    "Total work records and gift card sales in the current filter range.",
  "全部项目数量 = 记工数量 + 礼物卡销售张数。限定员工、仅大费、仅小费或仅高亮记工时，不计店铺级礼物卡销售。":
    "All item count = work records + gift card sales. Store-level gift card sales are excluded when filtering by employee, service fees only, tips only, or highlighted records only.",
  "客人实际支付的服务费、小费与购买礼物卡的实际付款总和。":
    "Service fees, tips, and actual gift card purchase payments made by customers.",
  "客人总付款 = 实收服务费 + 小费总额 + 礼物卡销售实际收款。":
    "Total customer payments = service fees collected + total tips + actual gift card sale receipts.",
  卖卡现金收款: "Gift card sale cash",
  "客人购买礼物卡时以现金支付的金额，不进入任何员工现金结算。":
    "Cash paid to purchase gift cards; it is excluded from every employee cash settlement.",
  "卖卡现金收款 = Σ 礼物卡销售记录中的现金付款。":
    "Gift card sale cash = Σ cash payments in gift card sales.",
  卖卡刷卡收款: "Gift card sale card payments",
  "客人购买礼物卡时以刷卡支付的金额。": "Card payments used to purchase gift cards.",
  "卖卡刷卡收款 = Σ 礼物卡销售记录中的刷卡付款。":
    "Gift card sale card payments = Σ card payments in gift card sales.",
  礼物卡销售收入: "Gift card sale income",
  "卖出礼物卡实际收到的全部款项，全部算作店铺收入，不参与员工分成。":
    "All actual gift card sale receipts count as store income and are not shared with employees.",
  "礼物卡销售收入 = 卖卡现金收款 + 卖卡刷卡收款。":
    "Gift card sale income = gift card sale cash + gift card sale card payments.",
  礼物卡核销支出: "Gift card redemption expense",
  "客人使用礼物卡支付的大费和小费，按店铺支出处理。":
    "Service fees and tips paid with gift cards are treated as store expense.",
  "礼物卡核销支出 = 礼物卡大费 + 礼物卡小费。":
    "Gift card redemption expense = gift card service fees + gift card tips.",
  "店铺在当前范围内的经营收入；卖卡记收入，用卡核销记支出。":
    "Store operating income in the current range; sales count as income and redemptions as expense.",
  "店铺收入 = 营业额 + 现金小费 + 刷卡小费 − 员工总收入。礼卡服务金额已从营业额扣除，不再重复扣款。":
    "Store income = revenue + cash tips + card tips − employee earnings. Gift-card service payments have already been deducted from revenue and are not deducted again.",
  礼物卡与店铺收入: "Gift cards and store income",
  "卖卡全部计入店铺收入；客人使用礼物卡付款时，核销金额计为店铺支出。":
    "Gift card sales count fully as store income; redeemed gift card payments count as store expense.",
  礼物卡销售明细: "Gift card sale details",
  全部项目数: "All items",
  记工数: "Work records",
  "左侧记工数（含占位）": "Left-side records (including placeholders)",
  "含服务、小费和礼物卡销售实收": "Includes services, tips, and actual gift card sale receipts",
  "卖卡记收入，核销记支出": "Sales are income; redemptions are expense",
  "营业额＋现金小费＋刷卡小费－员工应得": "Revenue + cash tips + card tips − employee earnings",
  "礼物卡大费＋礼物卡小费": "Gift card service fees + gift card tips",
  "折后大费业绩 + 礼物卡销售收入 − 礼物卡核销支出。在经营分析的每日小计中显示，不包含小费。":
    "Performance after discounts + gift card sale income − gift card redemption expense. Shown in Business analytics daily subtotals; tips are excluded.",
  不进入员工现金结算: "Excluded from employee cash settlement",
  卖卡刷卡实收: "Actual card receipts from gift card sales",
  "实收服务费＋小费＋礼物卡销售": "Service fees collected + tips + gift card sales",
  付款方式默认选择全部: "Payment method defaults to All",
  "月度汇总中为实际收到大费 + 小费总额 + 礼物卡销售实际收款；单条记工仍只显示该次服务与小费。":
    "In finance summaries, service fees collected + total tips + actual gift card sale receipts. An individual work record still shows only that service and its tip.",
  "卖出礼物卡的现金和刷卡实际收款，全部算作店铺收入，不参与员工分成。":
    "Actual cash and card receipts from gift card sales all count as store income and are not shared with employees.",
  "客人使用礼物卡支付的大费 + 礼物卡小费，全部算作店铺支出。":
    "Gift card service fees + gift card tips all count as store expense.",
  "营业额 + 现金小费 + 刷卡小费 − 员工总收入。礼卡服务金额已从营业额扣除，不再重复扣款。":
    "Revenue + cash tips + card tips − employee earnings. Gift-card service payments have already been deducted from revenue and are not deducted again.",
  "卖卡实际收款全部计入店铺收入，不参与员工分成；礼物卡销售现金不会计入任何员工的现金结算。客人使用礼物卡支付的大费和小费则作为店铺支出。财务页“礼物卡”标签可查看销售资料及同卡多条使用记录。":
    "Actual gift card sale receipts all count as store income and are not shared with employees; sale cash is excluded from employee cash settlement. Service fees and tips paid with gift cards count as store expense. Use Finance → Gift cards to view sales and multiple usage records for the same card.",
  "今日总结显示大费总额、折扣总额、礼物卡销售、礼物卡核销支出和店铺收入，不单独显示小费总额；店铺收入仍按“营业额＋现金小费＋刷卡小费－员工总收入”计算。":
    "Today's summary shows gross service fees, discounts, gift card sales, gift card redemption expense, and store income, without a separate total-tips card. Store income still equals revenue + cash tips + card tips − employee earnings.",
  "财务汇总的付款方式默认选择“全部”。页面先显示关键结果，再分为项目与业绩、收款构成、礼物卡与店铺收入、工资与现金结算。店铺级全部项目数量、客人总付款和日结合计会纳入礼物卡销售；每日小计改为在营业日后首先显示“今日流水”，按“折后大费业绩＋礼物卡销售收入－礼物卡核销支出”计算，并隐藏全部项目数、记工数、实收服务费、小费和客人总付款。限定员工、仅大费、仅小费或仅高亮记工时，店铺级礼物卡销售不进入该筛选结果。汇总、组成明细和 CSV 导出使用同一筛选口径。卡片右上角的圆形“！”可查看对应词条解释和计算方法；电脑可悬停或聚焦，手机可点击。点击卡片会打开独立组成明细，可在明细内左右滑动。":
    "The payment method in Finance Summary defaults to All. Key results appear first, followed by Services and performance, Payment breakdown, Gift cards and store income, and Wages and cash settlement. Store-level all item count, total customer payments, and closing totals include gift card sales. Daily subtotals now show Daily turnover immediately after the business date, calculated as performance after discounts + gift card sale income − gift card redemption expense, and hide all item count, work record count, service fees collected, tips, and total customer payments. Store-level gift card sales are excluded when filtering by employee, service fees only, tips only, or highlighted records only. Summary, details, and CSV export use the same filter. Use the round ! on a card for its definition and formula; select a card to open a horizontally scrollable breakdown.",
  "如果同一范围内又卖出一张实收 $95 的礼物卡，并有 $30 礼物卡核销，则全部项目数量增加 1，客人总付款再增加 $95；店铺收入在原公式基础上加 $95、再减 $30。":
    "If the same range also has a gift card sold for $95 and $30 redeemed, all item count increases by 1 and total customer payments increase by $95; store income adds $95 and then subtracts $30.",
});

Object.assign(ENGLISH_TRANSLATIONS, {
  // Privacy page (app/privacy/page.tsx). 姓名, 密码 and AI 助手 reuse the entries above. The iOS App also
  // translates 隐私政策 (MNStrings), so its English stays the same as there.
  "隐私政策｜Massage note": "Privacy policy | Massage note",
  "Massage note 收集哪些信息、怎样使用和保存，以及怎样删除账号":
    "What Massage note collects, how it is used and stored, and how to delete your account",
  隐私政策: "Privacy policy",
  "最后更新：2026 年 12 月 19 日": "Last updated: December 19, 2026",
  "Massage note 是按摩店内部使用的记工和账目工具，包括网页版和 iOS App。本页说明我们收集哪些信息、为什么收集、保存在哪里，以及怎样删除账号。":
    "Massage note is a work-record and bookkeeping tool used inside massage stores, on the web and as an iOS app. This page explains what we collect, why, where it is stored, and how to delete your account.",
  我们收集的信息: "What we collect",
  手机号: "Phone number",
  "用来注册和登录，也是你账号的标识。": "Used to sign up and sign in, and identifies your account.",
  "显示在你所在的店里；加入店铺时，用来匹配店里已有的员工档案。":
    "Shown in the stores you belong to. When you join a store, it is used to match an employee profile the store already has.",
  "用户 ID": "User ID",
  "系统为你的账号生成的编号，用来关联你在各店的成员身份。":
    "An identifier the system creates for your account to link your memberships in each store.",
  "只有设置了密码才会有。我们只保存一串无法还原成密码的摘要。":
    "Only if you set one. We keep only a hash that cannot be turned back into the password.",
  店里的记录: "Store records",
  "记工、收款、小费、工资、礼物卡和支出等，由店里的成员录入，归店铺所有；店里为发送日结短信登记的手机号也在其中。系统还会记录谁在什么时候改了什么。":
    "Services, payments, tips, wages, gift cards, expenses and similar records, entered by store members and belonging to the store. This includes phone numbers a store registers for sending closing statements by text. The system also records who changed what, and when.",
  语音: "Voice recordings",
  "使用语音输入时录下的声音，只用来转成文字，见下方「录音不会保存」。":
    "Audio recorded when you use voice input. It is used only to produce text; see “Recordings are not kept” below.",
  发送的图片: "Images you send",
  "随助手消息发送的图片用于识别。我们不保存原图，识别后的回复会留在对话中。":
    "Images attached to assistant messages are used for recognition. We do not keep the original image. The reply remains in the conversation.",
  助手对话: "Assistant conversations",
  "你在 AI 助手里输入的问题和得到的回答，保存下来方便你之后接着查看。":
    "The questions you type in the AI assistant and the answers you get, saved so you can come back to them.",
  设备会话: "Device session",
  "登录后保存在设备上的登录凭证（App 放在钥匙串里，网页是浏览器 Cookie），以及语言、上次选择的店铺等设置。网页还会在浏览器里暂存还没保存的记工草稿。":
    "The sign-in credential kept on your device after you sign in (in the Keychain in the app, a browser cookie on the web), and settings such as your language and the last store you chose. The website also keeps unsaved record drafts in your browser.",
  网络地址: "IP address",
  "为防止滥用，服务器用 IP 地址的哈希值在短时间内统计请求次数，时间段结束后清除。":
    "To prevent abuse, the server counts requests over short periods using a hash of your IP address, and clears the count when the period ends.",
  微信记工机器人: "WeChat work bot",
  "店里把微信群接入记工机器人后才有：你在群里绑定的微信身份（发送人 ID）和它对应的店里成员身份，以及群里发给机器人的消息和机器人的回复。这些都属于店里的记录。":
    "Only if a store connects a WeChat group to the work bot: the WeChat identity (sender ID) you bind in the group and the store membership it is linked to, and the messages sent to the bot in the group along with its replies. All of this is part of the store's records.",
  为什么使用这些信息: "Why we use it",
  "这些信息只用来提供 App 的功能：登录、保存和显示店里的记录、计算工资和账目、把语音转成文字、让助手回答问题，以及在店里开启后发送日结和排工短信、在微信群里记工和查询。":
    "We use this information only to run the app: signing in, saving and showing store records, calculating wages and accounts, turning speech into text, answering your questions in the assistant, and, when a store turns them on, sending closing and schedule texts and recording and looking up work in WeChat groups.",
  "我们不跟踪你，不投放广告，不出售你的信息，也不拿它做营销。App 和网页里没有第三方统计或广告组件。":
    "We do not track you, show ads, sell your information, or use it for marketing. The app and the website contain no third-party analytics or advertising code.",
  谁能看到: "Who can see it",
  "在 App 和网页里，店里的记录只对这家店的成员开放，按角色决定能看多少：店主和经理可以查看和管理全店；员工可以查看当天的记工，过去营业日的记录和财务只能看自己的。":
    "In the app and on the website, a store's records are open only to that store's members, and each role sees a different amount. Owners and managers can view and manage the whole store. Employees can view the current day's records; for past business days they see only their own records and finances.",
  "有两种情况，店外的人也可能看到部分记录。一是链接：日结短信里的当日快照链接，以及店主或经理分享的员工结算单链接，不用登录就能打开，有效期内（最长 14 天）任何拿到链接的人都能看到其中的收入和记工。二是微信记工机器人：店里接入后，机器人的回复，包括查询结果，会发到那个微信群，群里的人都能看到。":
    "In two cases, people outside the store may see some records. First, links: the daily snapshot link in a closing text, and an employee statement link that an owner or manager shares, open without signing in, so anyone who has the link can see the earnings and work records in it until it expires (at most 14 days). Second, the WeChat work bot: once a store connects a group, the bot's replies, including query results, are posted to that WeChat group, where everyone in the group can see them.",
  "我们不会把你的信息提供给其他人。下面列出的服务商只为提供上述功能处理数据。":
    "We do not give your information to anyone else. The service providers listed below process it only to provide these features.",
  保存和处理的地方: "Where it is stored and processed",
  "线上服务运行在 Cloudflare Workers 上，账号和店里的记录保存在 Cloudflare D1 数据库。":
    "The online service runs on Cloudflare Workers. Accounts and store records are stored in a Cloudflare D1 database.",
  "Firebase Authentication（Google）": "Firebase Authentication (Google)",
  "发送和核对手机号登录的验证码。登录时可能出现 Google 的人机验证。":
    "Sends and checks the verification codes for phone sign-in. A Google human verification check may appear when you sign in.",
  语音识别: "Speech recognition",
  "由 OpenAI 或 MiniMax 把语音转成文字，取决于服务当时的配置。":
    "OpenAI or MiniMax turns speech into text, depending on how the service is configured at the time.",
  "你的问题、随消息发送的图片和回答所需的店里记录，经我们自己的服务器转发给 OpenAI 生成回答。":
    "Your question, attached images and the store records needed to answer it pass through our server to OpenAI to produce the reply.",
  短信: "Text messages",
  "店里开启日结或排工短信后，短信由我们自己的 Mac 通过苹果「信息」发送到员工手机。":
    "When a store turns on closing or schedule texts, our own Mac sends them to employees' phones through Apple Messages.",
  "店里接入后，群里 @ 机器人的消息经微信（腾讯）传到我们的服务器，机器人的回复也经微信发回群里。没有固定格式的说法交给语言模型理解。":
    "Once a store connects a group, messages that mention the bot in the group travel through WeChat (Tencent) to our server, and the bot's replies go back to the group through WeChat. Messages without a fixed format are interpreted by a language model.",
  备份: "Backups",
  "数据库每晚备份到我们自己的 NAS 存储设备，另有加密的备份保存在我们私有的 Google Drive。备份只用于故障恢复。":
    "The database is backed up every night to our own NAS storage device, and encrypted backups are also kept in our private Google Drive. Backups are used only to recover from failures.",
  "这些服务商按各自的隐私政策处理经过它们的数据。":
    "These providers handle the data that passes through them under their own privacy policies.",
  录音不会保存: "Recordings are not kept",
  "录音只用来转成文字，不会保存。App 里的录音临时文件上传后立即删除；服务器拿到文字后就丢弃录音，不写入数据库。转出的文字会填进输入框，由你决定是否发送。语音识别服务商对上传音频的处理适用它们自己的政策。":
    "Recordings are used only to produce text and are not kept. In the app, the temporary recording file is deleted right after upload. The server discards the recording once it has the text and never writes it to the database. The text goes into the input box, and you decide whether to send it. Speech recognition providers handle uploaded audio under their own policies.",
  怎样删除账号: "How to delete your account",
  "在 iOS App 里打开「我的 → 删除账号」。网页版目前没有删除入口。如果你还是某家店的店主，要先把店主转给别人或删除这家店。删除不能撤销。":
    "In the iOS app, go to Profile → Delete account. The website does not offer account deletion yet. If you still own a store, first transfer ownership to someone else or delete the store. Deletion cannot be undone.",
  "删除后，你的登录身份、手机号和密码会删除；各店的记工和账目保留在店里；助手对话记录不删除，但会与你的账号脱钩、匿名保留，任何人都无法再查看。":
    "When you delete your account, your sign-in identity, phone number and password are deleted. The work records and accounts at each store remain with the store. Assistant conversation records are not deleted, but they are detached from your account and kept anonymously, so nobody can view them anymore.",
  "同时，账号上的姓名和未处理的加入店铺申请会清除，你在各店的成员身份会停用并与账号解除关联，所有设备上的登录都会失效。店里为你登记的日结短信号码会从成员资料里清除，之后不再给它发日结短信。你账号的手机号以后可以重新注册，成为一个新账号。":
    "The name on your account and any pending requests to join a store are also removed. Your membership in each store is deactivated and unlinked from the account, and you are signed out on every device. The number a store registered for your closing texts is removed from your member profile, and no more closing texts are sent to it. Your account's phone number can later be used to sign up again as a new account.",
  "以下内容会留在店里，不会修改：店里的操作记录和短信发送记录中出现的这个号码，包括删除账号时留下的成员停用记录；店里接入过微信记工机器人的话，你的微信身份绑定和发给机器人的消息。停用的成员不能再通过机器人记工。删除前已经生成的备份不会逐份修改，只用于故障恢复。":
    "These stay with the store unchanged: that number where it appears in the store's operation history and text-delivery records, including the member-deactivation entry the deletion itself adds; and, if the store connected the WeChat work bot, your WeChat identity binding and the messages you sent to the bot. A deactivated member can no longer record work through the bot. Backups made before the deletion are not edited one by one; they are used only to recover from failures.",
  政策变更: "Changes to this policy",
  "内容有变化时，我们会更新本页和顶部的日期。":
    "If this policy changes, we will update this page and the date at the top.",
});

const DYNAMIC_TRANSLATIONS: Array<[RegExp, (...groups: string[]) => string]> = [
  [
    /^云端数据库今日免费额度已用完，预计 (\d{2}:\d{2}) 自动恢复。期间不能查看或保存记录；请保留本页，恢复后刷新再提交。$/u,
    (time) =>
      `Today's free cloud database quota is used up. Service resumes automatically at about ${time}. Records cannot be viewed or saved until then; keep this page open, then refresh and submit after it resumes.`,
  ],
  [
    /^Mac 信息 App 返回错误 (\d+)，请在接收手机上核对。$/u,
    (code) => `Messages on the Mac reported error ${code}. Check the recipient’s phone.`,
  ],
  [/^每月 (\d+) 日重置$/u, (day) => `Resets monthly on day ${day}`],
  [/^每(周[一二三四五六日])重置$/u, (day) => `Resets every ${translateText(day, "en-US")}`],
  [/^已接入 (\d+) 个群$/u, (count) => `${count} ${count === "1" ? "group" : "groups"} connected`],
  [/^(\d+) 个群$/u, (count) => `${count} ${count === "1" ? "group" : "groups"}`],
  [/^(\d+) 位员工$/u, (count) => `${count} ${count === "1" ? "employee" : "employees"}`],
  [/^最近 (\d+) 条$/u, (count) => `Latest ${count} ${count === "1" ? "entry" : "entries"}`],
  [/^确认解除 (.+) 的微信绑定吗？$/u, (name) => `Unlink ${name}'s WeChat identity?`],
  [
    /^按 (\d+) 个已日结日计算（折扣后）$/u,
    (count) => `Based on ${count} closed days (after discounts)`,
  ],
  [/^过去(\d+)天平均营业额$/u, (count) => `Average revenue over ${count} closed days`],
  [/^已选 (\d+) 人$/u, (count) => `${count} selected`],
  [/^(\d+) 张$/u, (count) => `${count} cards`],
  [
    /^(\d+) 条记工，(\d+) 张礼物卡销售；表格可左右滑动查看全部金额。$/u,
    (records, sales) =>
      `${records} work records and ${sales} gift card sales; scroll horizontally to view all amounts.`,
  ],
  [
    /^(\d+) 条记工＋(\d+) 张礼物卡$/u,
    (records, sales) => `${records} work records + ${sales} gift cards`,
  ],
  [/^(\d+) 张，全部计入店铺收入$/u, (count) => `${count} cards, all included in store income`],
  [
    /^(\d+) 条记工 · (\d+) 张礼物卡$/u,
    (records, sales) => `${records} work records · ${sales} gift cards`,
  ],
  [/^(\d+) 张 · 实际收入$/u, (count) => `${count} cards · Actual income`],
  [
    /^(\d+) 张 · 现金 (.+?) · 刷卡 (.+)$/u,
    (count, cash, card) =>
      `${count} cards · Cash ${translateText(cash, "en-US")} · Card ${translateText(card, "en-US")}`,
  ],
  [
    /^折扣 -(.+?) · 实收 (.+)$/u,
    (discount, collected) =>
      `Discount -${translateText(discount, "en-US")} · Collected ${translateText(collected, "en-US")}`,
  ],
  [/^面值 (.+)$/u, (amount) => `Face value ${translateText(amount, "en-US")}`],
  [
    /^面值满 (.+?) 时应用 (.+)$/u,
    (amount, rate) => `Applies ${rate} at ${translateText(amount, "en-US")} face value`,
  ],
  [
    /^网上卖卡 · 用户名 (.+?) 已记录，金额全部计入店铺收入$/u,
    (username) =>
      `Online sale for ${username} recorded; the full amount is included in store income`,
  ],
  [/^网上卖卡 · 用户名 (.+)$/u, (username) => `Online sale · Username ${username}`],
  [/^用户名 (.+)$/u, (username) => `Username ${username}`],
  [
    /^(\d+) 次购买 · 实收 (.+)$/u,
    (count, amount) => `${count} purchases · Collected ${translateText(amount, "en-US")}`,
  ],
  [/^(\d+) 次购买$/u, (count) => `${count} purchases`],
  [
    /^礼物卡 (.+?) 已记录，金额全部计入店铺收入$/u,
    (serial) => `Gift card ${serial} recorded; the full amount is included in store income`,
  ],
  [
    /^(\d+) 条 · 共 (.+)$/u,
    (count, amount) => `${count} entries · ${translateText(amount, "en-US")} total`,
  ],
  [
    /^现金 (.+?)＋刷卡 (.+)$/u,
    (cash, card) => `Cash ${translateText(cash, "en-US")} + card ${translateText(card, "en-US")}`,
  ],
  [
    /^(现金|刷卡|礼物卡) (.+) 美元$/u,
    (method, amount) => `${translateText(method, "en-US")} ${amount} dollars`,
  ],
  [/^现金 (.+)$/u, (amount) => `Cash ${translateText(amount, "en-US")}`],
  [/^刷卡 (.+)$/u, (amount) => `Card ${translateText(amount, "en-US")}`],
  [/^礼物卡 (.+)$/u, (amount) => `Gift card ${translateText(amount, "en-US")}`],
  [/^大费 (.+)$/u, (amount) => `Service fees ${translateText(amount, "en-US")}`],
  [/^小费 (.+)$/u, (amount) => `Tips ${translateText(amount, "en-US")}`],
  [/^合计 (.+)$/u, (amount) => `Total ${translateText(amount, "en-US")}`],
  [
    /^大费：(.+?) · 小费：(.+?)( · 有加项)?$/u,
    (service, tip, hasAddons) =>
      `Service fees: ${translateText(service, "en-US")} · Tips: ${translateText(tip, "en-US")}${hasAddons ? " · Add-ons" : ""}`,
  ],
  [/^已移除 (.+) 的当天上班记录$/u, (name) => `Removed today’s attendance for ${name}`],
  [/^已隐藏 (.+)$/u, (name) => `Hidden ${name}`],
  [/^已恢复 (.+)$/u, (name) => `Restored ${name}`],
  [/^已隐藏员工 · (\d+)$/u, (count) => `Hidden employees · ${count}`],
  [/^折扣 (.+)$/u, (amount) => `Discount ${amount.replace(/^US\$/, "$")}`],
  [/^(\d+) 秒后可重发$/u, (seconds) => `Resend in ${seconds}s`],
  [/^(\d+) 条记工$/u, (count) => (count === "1" ? "1 record" : `${count} records`)],
  [/^(\d+) 分钟$/u, (minutes) => `${minutes} minutes`],
  [/^(\d+) 单$/u, (count) => (count === "1" ? "1 record" : `${count} records`)],
  [/^(\d+) 条$/u, (count) => `${count} items`],
  [/^(\d+) 项$/u, (count) => `${count} items`],
  [/^(\d+) 个$/u, (count) => `${count} requests`],
  [/^(\d+) 人在职$/u, (count) => `${count} active`],
  [/^(\d+) 项启用$/u, (count) => `${count} enabled`],
  [/^(\d+) 项启用 · (\d+) 项$/u, (enabled, total) => `${enabled} enabled · ${total} items`],
  [/^(\d+) 单待结账$/u, (count) => `${count} awaiting payment`],
  [/^(\d+) 项需要核对$/u, (count) => `${count} items to review`],
  [
    /^已排队 (\d+) 位员工(?:，跳过 (\d+) 位)?$/u,
    (queued, skipped) =>
      `${queued} ${queued === "1" ? "employee" : "employees"} queued${skipped ? `, ${skipped} skipped` : ""}`,
  ],
  [/^(\d{4}-\d{2}-\d{2}) 至 (\d{4}-\d{2}-\d{2})$/u, (from, to) => `${from} to ${to}`],
  [/^混合付款 · 仅计(.+)$/u, (scope) => `Mixed payment · ${translateText(scope, "en-US")} only`],
  [
    /^(.+)超出系统允许范围$/u,
    (label) => `${translateText(label, "en-US")} exceeds the allowed range`,
  ],
  [/^(\d+) 项提醒$/u, (count) => (count === "1" ? "1 reminder" : `${count} reminders`)],
  [/^(\d+) 项提示$/u, (count) => `${count} notices`],
  [/^(.+) (\d+) 条$/u, (label, count) => `${translateText(label, "en-US")}: ${count}`],
  [/^第 (\d+) 次日结$/u, (cycle) => `Closing #${cycle}`],
  [
    /^营业日已日结(?: · 第 (\d+) 次)?$/u,
    (cycle) => (cycle ? `Business date closed · Cycle ${cycle}` : "Business date closed"),
  ],
  [/^(.+)的个人日结$/u, (name) => `${name}'s employee closing`],
  [/^(.+)个人日结$/u, (name) => `${name} employee closing`],
  [/^(.+)的个人日结图片预览$/u, (name) => `Employee closing image preview for ${name}`],
  [/^(.+) · 个人日结$/u, (store) => `${store} · Employee closing`],
  [/^(.+) (\d{4}-\d{2}-\d{2}) 个人日结$/u, (name, date) => `${name} ${date} employee closing`],
  [
    /^已按当前设备宽度生成 (\d+) × (\d+) PNG$/u,
    (width, height) => `Generated a ${width} × ${height} PNG for this device width`,
  ],
  [/^(.+)格式不正确$/u, (label) => `${translateText(label, "en-US")} has an invalid format`],
  [
    /^(.+)必须在 0% 到 100% 之间$/u,
    (label) => `${translateText(label, "en-US")} must be between 0% and 100%`,
  ],
  [
    /^(.+)必须是非负金额，最多(?:保留)?两位小数$/u,
    (label) =>
      `${translateText(label, "en-US")} must be non-negative with at most two decimal places`,
  ],
  [
    /^(.+)必须是 0 到 100 之间的数字$/u,
    (label) => `${translateText(label, "en-US")} must be a number from 0 to 100`,
  ],
  [/^(.+)不能超过 100%$/u, (label) => `${translateText(label, "en-US")} cannot exceed 100%`],
  [/^预览将在 (.+) 过期$/u, (time) => `Preview expires at ${time}`],
  [
    /^(.+)：(.+)，查看组成明细$/u,
    (label, value) =>
      `${translateText(label, "en-US")}: ${value.replace(/^US\$/, "$")}; view breakdown`,
  ],
  [
    /^查看“(.+)”的解释和计算方法$/u,
    (label) => `View the definition and calculation for ${translateText(label, "en-US")}`,
  ],
  [/^(.+)，查看组成明细$/u, (label) => `${translateText(label, "en-US")}; view breakdown`],
  [/^累计应得 (.+)$/u, (amount) => `Cumulative earnings ${amount.replace(/^US\$/, "$")}`],
  [
    /^查看(.+)第 (\d+) 单$/u,
    (label, index) => `View ${translateText(label, "en-US")} record #${index}`,
  ],
  [
    /^(.+)(项目数量|主要项目|额外项目|大费基数|折扣|折后大费|实收服务费|小费|客人总付款|大费工资|总收入|员工总收入|今日流水)$/u,
    (prefix, label) => `${prefix} ${translateText(label, "en-US")}`,
  ],
  [
    /^确认恢复 (.+) 的这条记工吗？恢复后会重新计入财务。$/u,
    (name) => `Restore this record for ${name}? It will be included in financial totals again.`,
  ],
  [
    /^确认恢复 (.+) 的这张占位小卡吗？恢复后只在主表占位，不计入财务。$/u,
    (name) =>
      `Restore this placeholder card for ${name}? It will appear only on the board and is excluded from financial totals.`,
  ],
  [
    /^确认恢复礼物卡 (.+) 的销售记录吗？恢复后会重新计入店铺收入。$/u,
    (serial) =>
      `Restore the sale for gift card ${serial}? It will be included in store income again.`,
  ],
  [
    /^请输入店铺名称“(.+)”确认删除$/u,
    (name) => `Enter the store name “${name}” to confirm deletion`,
  ],
  [
    /^主要项目“(.+)”(.+) 分钟价格$/u,
    (name, duration) => `${translateRegisteredCatalogText(name)} ${duration}-minute price`,
  ],
  [
    /^主要项目“(.+)”提成$/u,
    (name) => `${translateRegisteredCatalogText(name)} main-service commission`,
  ],
  [/^额外项目“(.+)”金额$/u, (name) => `${translateRegisteredCatalogText(name)} add-on amount`],
  [/^额外项目“(.+)”提成$/u, (name) => `${translateRegisteredCatalogText(name)} add-on commission`],
  [/^折扣“(.+)”金额$/u, (name) => `${translateRegisteredCatalogText(name)} discount amount`],
  [
    /^(.+)第 (\d+) 个时长$/u,
    (name, index) => `${translateRegisteredCatalogText(name)} duration #${index}`,
  ],
  [
    /^(.+)第 (\d+) 个价格$/u,
    (name, index) => `${translateRegisteredCatalogText(name)} price #${index}`,
  ],
  [/^(.+) 分钟价格$/u, (duration) => `${duration}-minute price`],
  [
    /^(.+)(名称|简称|金额|默认提成|排序|分钟|提成)$/u,
    (prefix, label) => `${prefix} ${translateText(label, "en-US")}`,
  ],
  [/^第 (\d+) 个时长$/u, (index) => `Duration #${index}`],
  [/^第 (\d+) 个价格$/u, (index) => `Price #${index}`],
  [/^默认提成 (.+)%$/u, (rate) => `Default commission ${rate}%`],
  [/^付款差额 (.+)$/u, (amount) => `Payment difference ${translateText(amount, "en-US")}`],
  [/^ · 营业日 (.+)$/u, (date) => ` · Business date ${date}`],
  [/^给(.+)的消息$/u, (title) => `Message ${translateText(title, "en-US")}`],
  [/^收起(.+)$/u, (title) => `Collapse ${translateText(title, "en-US")}`],
  [/^打开(.+)$/u, (title) => `Open ${translateText(title, "en-US")}`],
  [/^当前身份：(.+)。$/u, (role) => `Current role: ${translateText(role, "en-US")}.`],
  [
    /^(\d{4}) 年 (\d+) 月 (\d+) 日$/u,
    (year, month, day) =>
      new Intl.DateTimeFormat("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      }).format(
        new Date(`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T12:00:00.000Z`),
      ),
  ],
  [/^US\$(.+)$/u, (amount) => `$${amount}`],
];

type CatalogNameKind = "service" | "addon" | "discount";

const CATALOG_NAME_TRANSLATIONS: Record<string, string> = {
  // Main massage services.
  按摩: "Massage",
  大身体: "Large Body Massage",
  小身体: "Small Body Massage",
  全身按摩: "Full Body Massage",
  身体按摩: "Body Massage",
  瑞典按摩: "Swedish Massage",
  深层组织按摩: "Deep Tissue Massage",
  深层按摩: "Deep Tissue Massage",
  泰式按摩: "Thai Massage",
  中式按摩: "Chinese Massage",
  传统中式按摩: "Traditional Chinese Massage",
  推拿: "Tuina Massage",
  中医推拿: "Traditional Chinese Tuina",
  足疗: "Foot Reflexology",
  足底按摩: "Foot Massage",
  脚底按摩: "Foot Massage",
  头部按摩: "Head Massage",
  头疗: "Head Therapy",
  颈肩按摩: "Neck & Shoulder Massage",
  肩颈按摩: "Neck & Shoulder Massage",
  背部按摩: "Back Massage",
  腰背按摩: "Lower Back Massage",
  四手按摩: "Four Hands Massage",
  夫妻按摩: "Couples Massage",
  情侣按摩: "Couples Massage",
  孕妇按摩: "Prenatal Massage",
  产前按摩: "Prenatal Massage",
  运动按摩: "Sports Massage",
  淋巴按摩: "Lymphatic Drainage Massage",
  淋巴排毒: "Lymphatic Drainage",
  芳香按摩: "Aromatherapy Massage",
  精油按摩: "Essential Oil Massage",
  热石按摩: "Hot Stone Massage",
  穴位按摩: "Acupressure Massage",
  指压: "Acupressure",
  面部按摩: "Facial Massage",
  儿童按摩: "Children's Massage",
  老年按摩: "Senior Massage",
  放松按摩: "Relaxation Massage",
  理疗按摩: "Therapeutic Massage",
  经络按摩: "Meridian Massage",

  // Add-ons and treatments commonly configured by a store owner.
  热石: "Hot Stone",
  热石加项: "Hot Stone Add-on",
  精油: "Essential Oil",
  精油加项: "Essential Oil Add-on",
  药油: "Medicated Oil",
  香薰: "Aromatherapy",
  拔罐: "Cupping",
  刮痧: "Gua Sha",
  艾灸: "Moxibustion",
  耳烛: "Ear Candling",
  足浴: "Foot Soak",
  洗脚: "Foot Soak",
  头部: "Head",
  肩颈: "Neck & Shoulders",
  颈肩: "Neck & Shoulders",
  背部: "Back",
  足部: "Feet",
  加钟: "Extra Time",
  加时: "Extra Time",
  升级: "Upgrade",
  草药理疗: "Herbal Treatment",

  // Discounts.
  会员优惠: "Member Discount",
  会员折扣: "Member Discount",
  会员减: "Member Discount",
  新客优惠: "New Customer Discount",
  首次优惠: "First Visit Discount",
  现金优惠: "Cash Discount",
  生日优惠: "Birthday Discount",
  节日优惠: "Holiday Discount",
  套餐优惠: "Package Discount",
  组合优惠: "Bundle Discount",
  员工优惠: "Employee Discount",
  工作日优惠: "Weekday Discount",
  周一至周四自动折扣: "Monday–Thursday Automatic Discount",
  折扣: "Discount",
  优惠: "Discount",
};

const CATALOG_NAME_PARTS: Array<[string, string]> = [
  ["深层组织", "Deep Tissue"],
  ["传统中式", "Traditional Chinese"],
  ["淋巴排毒", "Lymphatic Drainage"],
  ["自定义", "Custom"],
  ["豪华", "Deluxe"],
  ["高级", "Premium"],
  ["特色", "Signature"],
  ["经典", "Classic"],
  ["标准", "Standard"],
  ["基础", "Basic"],
  ["瑞典", "Swedish"],
  ["泰式", "Thai"],
  ["中式", "Chinese"],
  ["深层", "Deep Tissue"],
  ["全身", "Full Body"],
  ["身体", "Body"],
  ["肩颈", "Neck & Shoulders"],
  ["颈肩", "Neck & Shoulders"],
  ["热石", "Hot Stone"],
  ["精油", "Essential Oil"],
  ["足底", "Foot"],
  ["脚底", "Foot"],
  ["头部", "Head"],
  ["背部", "Back"],
  ["腰背", "Lower Back"],
  ["面部", "Facial"],
  ["足疗", "Foot Reflexology"],
  ["推拿", "Tuina Massage"],
  ["拔罐", "Cupping"],
  ["刮痧", "Gua Sha"],
  ["艾灸", "Moxibustion"],
  ["耳烛", "Ear Candling"],
  ["淋巴", "Lymphatic"],
  ["经络", "Meridian"],
  ["放松", "Relaxation"],
  ["运动", "Sports"],
  ["孕妇", "Prenatal"],
  ["产前", "Prenatal"],
  ["四手", "Four Hands"],
  ["夫妻", "Couples"],
  ["情侣", "Couples"],
  ["芳香", "Aromatherapy"],
  ["穴位", "Acupressure"],
  ["会员", "Member"],
  ["新客", "New Customer"],
  ["首次", "First Visit"],
  ["现金", "Cash"],
  ["生日", "Birthday"],
  ["节日", "Holiday"],
  ["套餐", "Package"],
  ["组合", "Bundle"],
  ["员工", "Employee"],
  ["工作日", "Weekday"],
  ["按摩", "Massage"],
  ["理疗", "Therapy"],
  ["加项", "Add-on"],
  ["优惠", "Discount"],
  ["折扣", "Discount"],
  ["足", "Foot"],
  ["脚", "Foot"],
];

const registeredCatalogNames = new Map<string, { kind: CatalogNameKind; translation: string }>();

function automaticCatalogNameTranslation(value: string): string {
  const source = value.trim();
  if (!/[\p{Script=Han}]/u.test(source)) return source;
  const exact = CATALOG_NAME_TRANSLATIONS[source];
  if (exact) return exact;

  const leadingDuration = source.match(/^(\d+)\s*(?:分钟|分)\s*(.+)$/u);
  if (leadingDuration) {
    const translatedName = automaticCatalogNameTranslation(leadingDuration[2]!);
    if (translatedName !== leadingDuration[2])
      return `${leadingDuration[1]}-minute ${translatedName}`;
  }
  const trailingDuration = source.match(/^(.+?)\s*(\d+)\s*(?:分钟|分)$/u);
  if (trailingDuration) {
    const translatedName = automaticCatalogNameTranslation(trailingDuration[1]!);
    if (translatedName !== trailingDuration[1])
      return `${trailingDuration[2]}-minute ${translatedName}`;
  }

  let translated = source.replace(/[+、／/]|(?:和|与)/gu, " & ");
  for (const [chinese, english] of CATALOG_NAME_PARTS) {
    translated = translated.replaceAll(chinese, ` ${english} `);
  }
  translated = translated.replace(/\s+/gu, " ").trim();
  return /[\p{Script=Han}]/u.test(translated) ? source : translated;
}

function registerCatalogName(value: unknown, kind: CatalogNameKind) {
  if (typeof value !== "string" || !value.trim()) return;
  const source = value.trim();
  registeredCatalogNames.set(source, {
    kind,
    translation: automaticCatalogNameTranslation(source),
  });
}

function registerCatalogGroup(value: unknown, kind: CatalogNameKind) {
  if (!Array.isArray(value)) return;
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    registerCatalogName(record.fullName ?? record.name, kind);
    registerCatalogName(record.shortName, kind);
  }
}

/** Registers store-defined catalog strings before React renders their API payload. */
export function registerCatalogNamesFromPayload(payload: unknown, requestPath = "") {
  const visited = new WeakSet<object>();
  function visit(value: unknown) {
    if (!value || typeof value !== "object") return;
    if (visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    const record = value as Record<string, unknown>;
    registerCatalogGroup(record.serviceItems, "service");
    registerCatalogGroup(record.addonItems, "addon");
    registerCatalogGroup(record.discountItems, "discount");
    if (record.serviceSnapshot && typeof record.serviceSnapshot === "object") {
      const snapshot = record.serviceSnapshot as Record<string, unknown>;
      registerCatalogName(snapshot.name, "service");
      registerCatalogName(snapshot.shortName, "service");
    }
    registerCatalogGroup(record.addonSnapshots, "addon");
    registerCatalogGroup(record.discountSnapshots, "discount");
    if (requestPath.includes("/ai/") && typeof record.service === "string") {
      registerCatalogName(record.service, "service");
    }
    Object.values(record).forEach(visit);
  }
  visit(payload);
}

function translateRegisteredCatalogText(value: string): string {
  const exact = registeredCatalogNames.get(value);
  if (exact) return exact.translation;
  const matches = [...registeredCatalogNames.entries()]
    .filter(([source]) => value.includes(source))
    .sort(([left], [right]) => right.length - left.length);
  if (matches.length === 0) return value;
  let protectedText = value;
  const replacements: string[] = [];
  for (const [source, entry] of matches) {
    if (!protectedText.includes(source)) continue;
    const token = `\uE000${replacements.length}\uE001`;
    protectedText = protectedText.replaceAll(source, token);
    replacements.push(entry.translation);
  }
  return protectedText.replace(
    /\uE000(\d+)\uE001/gu,
    (_match, index: string) => replacements[Number(index)] ?? "",
  );
}

export function translateText(value: string, locale: AppLocale): string {
  if (locale === "zh-CN" || !value) return value;
  if (value.includes("\n"))
    return value
      .split("\n")
      .map((line) => translateText(line, locale))
      .join("\n");
  const leading = value.match(/^\s*/u)?.[0] ?? "";
  const trailing = value.match(/\s*$/u)?.[0] ?? "";
  const core = value.slice(leading.length, value.length - trailing.length || undefined);
  const exact = ENGLISH_TRANSLATIONS[core];
  if (exact !== undefined) return `${leading}${exact}${trailing}`;
  for (const [pattern, format] of DYNAMIC_TRANSLATIONS) {
    const match = pattern.exec(core);
    if (match) return `${leading}${format(...match.slice(1))}${trailing}`;
  }
  const catalogText = translateRegisteredCatalogText(core);
  return catalogText === core ? value : `${leading}${catalogText}${trailing}`;
}

const API_ERROR_ENGLISH: Record<string, string> = {
  REQUEST_BODY_TOO_LARGE: "The request is too large. Import files must not exceed 50 MiB.",
  INVALID_JSON_BODY: "The request is not valid JSON. Check the file and try again.",
  STORE_DATA_OWNER_REQUIRED: "Only the store owner can import or export store data.",
  STORE_DATA_TOO_LARGE:
    "This store's data exceeds what one Cloudflare free-plan request can process. The NAS creates a full backup every night; ask the maintainer to import or export with the transfer tool.",
  STORE_BACKUP_INVALID:
    "The data file is invalid or incompatible. Check its format, checksum, and references.",
  STORE_IMPORT_PREVIEW_EXPIRED: "The import preview expired. Validate the file again.",
  STORE_IMPORT_PREVIEW_INVALID: "The file does not match this preview. Validate it again.",
  STORE_IMPORT_RECOVERY_REQUIRED: "Download a full backup of the current store first.",
  STORE_IMPORT_DATA_CHANGED:
    "Store data changed. Validate again and download a new recovery backup.",
  STORE_IMPORT_ALREADY_COMPLETED: "This import has already completed. Reload the page.",
  STORE_IMPORT_FAILED:
    "The import did not complete. Existing data was preserved. Check the file or preview it again later.",

  EXPENSE_NOT_FOUND: "Expense record not found.",
  EXPENSE_VERSION_CONFLICT: "This expense changed. Refresh and review it before retrying.",
  LOST_CUSTOMER_HISTORY_FORBIDDEN: "Employees can only view lost customers for today.",
  LOST_CUSTOMER_FUTURE_DATE: "Lost customers cannot be recorded for a future date.",
  LOST_CUSTOMER_WRITE_FORBIDDEN: "Employees can only change lost customers for today.",
  LOST_CUSTOMER_NOT_FOUND: "The lost customer record was not found.",
  LOST_CUSTOMER_VERSION_CONFLICT: "The lost customer record changed. Refresh and try again.",
  ACCOUNT_ALREADY_EXISTS:
    "This phone number is already registered. Sign in with a password or SMS code.",
  ACCOUNT_DISABLED: "This account is disabled. Contact the administrator.",
  ACCOUNT_NOT_INITIALIZED: "Your account profile has not been initialized. Sign in again.",
  ACTIVE_CLOSING_NOT_FOUND: "There is no active closing for this business date.",
  ACTIVE_MEMBERSHIP_REQUIRED: "You are not an active service member of this store.",
  ADDON_ITEM_NOT_FOUND: "The add-on does not exist or is disabled.",
  ADDON_SOURCE_REQUIRED: "A preset add-on must include its item ID.",
  AI_CONVERSATION_NOT_FOUND: "This AI conversation was not found.",
  AI_CUSTOM_ADDON_AMOUNT_REQUIRED: "A custom add-on requires an explicit amount.",
  AI_CUSTOM_DISCOUNT_AMOUNT_REQUIRED: "A custom discount requires an explicit amount.",
  AI_NOT_CONFIGURED:
    "AI is not configured. Manual records and financial queries are still available.",
  AI_OPERATION_UNSUPPORTED: "This AI operation is not supported yet.",
  AI_PREVIEW_ALREADY_CONSUMED:
    "This preview has already been applied and cannot be submitted again.",
  AI_PREVIEW_EXECUTING: "This preview is being applied. Do not submit it again.",
  AI_PREVIEW_EXPIRED: "The preview expired. Generate a new one.",
  AI_PREVIEW_NOT_CONFIRMABLE: "This preview cannot be applied.",
  AI_PREVIEW_NOT_FOUND: "The AI preview was not found.",
  AI_PREVIEW_NOT_PENDING: "This preview was applied, discarded, or expired.",
  AI_PROVIDER_UNAVAILABLE:
    "AI is temporarily unavailable. Manual records and Finance are still available.",
  AI_RECORD_NOT_UNIQUE:
    "The record was not found among today's visible records. Describe the employee, time, and service again.",
  AI_SELECTION_AMBIGUOUS:
    "The requested employee, service, or record is ambiguous. Be more specific.",
  AI_SERVICE_DURATION_AMBIGUOUS: "Select an available duration for this service.",
  AI_UPDATE_EMPTY: "No fields to change were recognized.",
  ALREADY_STORE_MEMBER: "You are already a member of this store.",
  AMOUNT_TOTAL_TOO_LARGE: "The total amount exceeds the allowed limit.",
  AUDIO_EMPTY: "No recording was received.",
  AUDIO_SEGMENT_TOO_LARGE: "A voice segment must be no more than 6 seconds.",
  AUDIO_SEGMENT_UNSUPPORTED: "Voice segments must use WAV format.",
  AUDIO_TOO_LARGE: "The recording must be no more than 8 MB or 60 seconds.",
  AUDIO_TYPE_UNSUPPORTED: "The recording must use the browser MP4/AAC format.",
  AUTH_UNAVAILABLE: "Sign-in service is temporarily unavailable. Try again shortly.",
  BOARD_NOT_FOUND: "There is no employee board for this business date.",
  BOARD_ROWS_MISMATCH: "The reorder list must include every current employee row.",
  BOARD_ROW_NOT_FOUND: "The employee row was not found.",
  BOARD_ROW_VERSION_CONFLICT: "The employee row changed on another device. Refresh and try again.",
  BOARD_VERSION_CONFLICT: "The employee order changed on another device. Refresh and try again.",
  BUSINESS_DATE_MISMATCH: "The business date must match the device-local date of the start time.",
  BUSINESS_DAY_ALREADY_CLOSED: "This business date is already closed.",
  BUSINESS_DAY_CLOSED: "This business date is closed. Reopen it before changing the board.",
  CASH_SETTLEMENT_ROWS_MISMATCH:
    "Settle all must include every employee and latest version on this page.",
  CASH_SETTLEMENT_ROW_NOT_FOUND:
    "The employee's cash settlement was not found for this business date.",
  CASH_SETTLEMENT_VERSION_CONFLICT:
    "The cash-settlement amounts or status changed. Refresh and try again.",
  CATALOG_ALREADY_INITIALIZED:
    "The store catalog is already initialized. Edit items from service management.",
  CATALOG_ITEM_NOT_FOUND: "The store catalog item was not found.",
  CATALOG_ITEM_VERSION_CONFLICT: "The item changed on another device. Refresh and try again.",
  CATALOG_ORDER_CONFLICT: "The catalog changed. Refresh before reordering it.",
  CLOSING_MEMBERSHIP_NOT_FOUND: "The active employee was not found.",
  CLOSING_VERSION_CONFLICT: "The closing status changed. Refresh and try again.",
  CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION: "Some employees still have cash due. Force closing?",
  CLOSING_WARNINGS_REQUIRE_FORCE:
    "Closing checks found issues. Resolve them or enter a reason to force the closing.",
  COMMISSION_ITEM_NOT_FOUND: "The commission item does not exist or was deleted.",
  COMMISSION_OVERRIDE_FORBIDDEN: "Employees cannot change commission rates.",
  CONFIRMED_PAYMENT_MISSING:
    "A confirmed record is missing payment fields and cannot be recalculated.",
  CSRF_MISMATCH: "The sign-in page expired. Refresh and try again.",
  CSRF_ORIGIN_REJECTED: "The request origin is not trusted. Refresh the page and try again.",
  DATABASE_NOT_READY: "The database is not ready. Try again later.",
  DATABASE_QUOTA_EXHAUSTED:
    "Today's free cloud database quota is used up. Nothing can be loaded or saved until it resets; try again later.",
  DEV_AUTH_DISABLED: "Local test sign-in is not enabled.",
  DEV_AUTH_SECRET_INVALID: "The local test sign-in secret is missing or too short.",
  DISCOUNT_ITEM_NOT_FOUND: "The discount does not exist or is disabled.",
  DISCOUNT_SOURCE_REQUIRED: "A preset discount must include its item ID.",
  DISPLAY_NAME_ALREADY_USED: "That in-store display name is already used by an active member.",
  EMPLOYEE_CLOSING_SCOPE_FORBIDDEN: "Employees can view only their own closing information.",
  END_TIME_MISSING: "The record is missing an end time.",
  END_BEFORE_START: "End time cannot be earlier than start time.",
  FINANCE_MEMBERSHIP_INVALID: "The filter includes an employee who does not belong to this store.",
  FINANCE_READ_FORBIDDEN: "Employees can view only their own financial data.",
  FIREBASE_NOT_CONFIGURED: "Phone sign-in is not configured. Contact the administrator.",
  FUTURE_BUSINESS_DAY: "Cash cannot be settled for a future business date.",
  GIFT_CARD_OPERATOR_INVALID: "Select an active employee at this store as the operator.",
  GIFT_CARD_FACE_VALUE_REQUIRED: "The gift card face value must be greater than 0.",
  GIFT_CARD_LEDGER_FORBIDDEN: "Only owners and managers can view the store gift card ledger.",
  GIFT_CARD_PAYMENT_MISMATCH: "Cash and card must add up to the amount due after discount.",
  GIFT_CARD_SALE_AMOUNT_REQUIRED: "The gift card payment total must be greater than 0.",
  GIFT_CARD_SALE_NOT_FOUND: "This gift card sale was not found.",
  GIFT_CARD_SALE_RESTORE_FORBIDDEN:
    "Only owners and managers can view or restore deleted gift card sales.",
  GIFT_CARD_SALE_VERSION_CONFLICT:
    "This gift card sale changed on another device. Refresh and try again.",
  GIFT_CARD_SALE_WRITE_FORBIDDEN:
    "Employees can edit gift card sales only for the current business date.",
  GIFT_CARD_USERNAME_REQUIRED: "Enter the username.",
  GIFT_CARD_SERIAL_DUPLICATE:
    "This gift card serial number has already been recorded. Check it and try again.",
  GIFT_CARD_SERIAL_EXHAUSTED:
    "Automatic four-digit serial numbers are exhausted. Enter an unused four-digit serial number or a username.",
  IDEMPOTENCY_KEY_EXPIRED: "This request ID expired. Generate a new one and try again.",
  IDEMPOTENCY_KEY_REUSED: "The same request ID cannot be used for different request data.",
  IDEMPOTENCY_REQUEST_IN_PROGRESS: "The same operation is already processing. Try again shortly.",
  INVALID_CURRENT_PASSWORD: "The current password is incorrect.",
  INVALID_DATE_RANGE: "The end date cannot be earlier than the start date.",
  INVALID_DEV_SESSION: "The local test session expired. Sign in again.",
  INVALID_FIREBASE_TOKEN: "The SMS-code sign-in expired. Sign in again.",
  INVALID_PASSWORD: "Password must be 8–72 characters.",
  INVALID_PAYROLL_PERIOD: "The covered end date cannot be earlier than the start date.",
  INVALID_PHONE_NUMBER: "Enter a valid international phone number.",
  INVALID_PHONE_OR_PASSWORD: "The phone number or password is incorrect.",
  INVALID_SESSION: "Your session expired. Sign in again.",
  INVALID_SESSION_REQUEST: "The sign-in request is incomplete. Try again.",
  JOIN_REQUEST_NOT_FOUND: "The access request was not found.",
  JOIN_REQUEST_VERSION_CONFLICT:
    "Someone else already handled this access request. Refresh and try again.",
  MEMBERSHIP_ALREADY_ACTIVE: "This member is already active.",
  MEMBERSHIP_NOT_ACTIVE: "This member is no longer active.",
  MEMBERSHIP_NOT_FOUND: "The store member was not found.",
  MEMBERSHIP_VERSION_CONFLICT:
    "The member commission changed on another device. Refresh and try again.",
  MANUAL_PRICE: "The service amount was entered manually.",
  NEGATIVE_PAYROLL_CONFIRMATION_REQUIRED:
    "A negative payroll total requires confirmation and a reason.",
  NEW_OWNER_ACCOUNT_REQUIRED: "The new owner must first claim an active login account.",
  PASSWORD_CHANGED: "The password has changed. Retry with the latest password.",
  AI_PAYMENT_INCOMPLETE:
    "Specify the service fee payment before confirming; a tip alone is insufficient.",
  NEW_OWNER_NOT_FOUND: "The new owner must be an active member of this store.",
  OWNER_ALREADY_ASSIGNED: "This member is already the store owner.",
  OWNER_PAYROLL_FORBIDDEN:
    "An owner's service earnings are excluded from payroll owed and payroll settlements.",
  OWNER_TRANSFER_REQUIRED: "An owner can only change role or leave through ownership transfer.",
  PASSWORD_ALREADY_SET: "This account already has a password. Sign in with it.",
  PASSWORD_LOGIN_UNAVAILABLE: "Password sign-in is temporarily unavailable. Use an SMS code.",
  PASSWORD_SETUP_REQUIRED: "This existing account does not have a password. Create one first.",
  PAYROLL_MEMBER_NOT_FOUND: "The payroll recipient was not found in this store.",
  PAYROLL_READ_FORBIDDEN: "Employees can view only their own payroll settlements.",
  PAYROLL_SETTLEMENT_NOT_FOUND: "The payroll settlement was not found.",
  PAYROLL_SETTLEMENT_VERSION_CONFLICT: "The payroll settlement changed. Refresh and try again.",
  RECORD_LIMIT_EXCEEDED:
    "This range has more than 999 confirmed records. Shorten the date range and try again.",
  SETTLEMENT_DATA_CHANGED:
    "Work records or settlement status changed. Generate the statement again and review the payment.",
  SETTLEMENT_ALREADY_CONFIRMED:
    "The selected range is already settled. No additional payment needs to be recorded.",
  SETTLEMENT_PAYMENT_TOO_LARGE:
    "The payment and deduction together cannot exceed the outstanding amount.",
  SETTLEMENT_PAYMENT_REQUIRED: "Enter a payment or deduction amount.",
  SETTLEMENT_PAYMENT_NEGATIVE: "An installment payment cannot be negative.",
  SETTLEMENT_DEDUCTION_TOO_LARGE: "The deduction cannot exceed the unsettled amount.",
  EMPTY_SETTLEMENT: "There are no confirmed work records to settle in this range.",
  SETTLEMENT_ATTACHMENTS_INCOMPLETE:
    "The settlement long image must be sent before completing the task.",
  SETTLEMENT_DELIVERY_AGENT_OFFLINE: "The Mac Messages agent is offline. Start it and try again.",
  SETTLEMENT_DELIVERY_NOT_CANCELLABLE:
    "Only a queued task that has not reached Messages can be cancelled.",
  SETTLEMENT_DELIVERY_NOT_RETRYABLE: "Only a failed settlement delivery can be retried.",
  SETTLEMENT_MEMBERSHIP_NOT_FOUND:
    "The active store member available for settlement was not found.",
  SETTLEMENT_MESSAGES_UNAVAILABLE:
    "The Mac Messages app has no available SMS, RCS, or iMessage service.",
  PAYMENT_MISMATCH: "The payment amounts do not match the expected service total.",
  PLACEHOLDER_READ_ONLY:
    "Placeholders can only be deleted or restored. They cannot be edited or paid.",
  PENDING_PAYMENT: "Payment is still pending on this record.",
  PHONE_ACCOUNT_CONFLICT:
    "This phone number is linked to another account. Contact the administrator.",
  PHONE_NUMBER_REQUIRED: "This sign-in account has no verifiable phone number.",
  PROFILE_REQUIRED: "Enter your name before creating a store.",
  RATE_LIMITED: "Too many attempts. Try again later.",
  REGISTRATION_REQUIRED: "First-time registration requires a name and password.",
  SERVICE_ITEM_NOT_FOUND: "The main service does not exist or is disabled.",
  SERVICE_PRICE_OPTION_REQUIRED: "Select a duration and price for this service.",
  SERVICE_PROVIDER_DISABLED: "You do not currently perform services and cannot clock in.",
  SERVICE_PROVIDER_NOT_FOUND: "An active service provider was not found in this store.",
  SERVICE_SELECTION_REQUIRED: "Select a preset service or enter a custom service.",
  SERVICE_SNAPSHOT_MISSING:
    "The record is missing its main-service snapshot and payment cannot be confirmed.",
  SESSION_REQUIRED: "Sign in to continue.",
  SHIFT_ALREADY_OPEN: "You are already clocked in and on today's board. Refresh the page.",
  SHIFT_NOT_FOUND: "This clock-in record was not found.",
  SHIFT_VERSION_CONFLICT: "The shift changed. Refresh and try again.",
  STORE_CAPABILITY_REQUIRED: "You do not have permission to perform this operation.",
  STORE_CODE_NOT_FOUND: "That store code was not found.",
  STORE_CODE_TAKEN: "That 6-digit store code is already used. Choose another code.",
  STORE_NOT_ACTIVE: "The store does not exist or is inactive.",
  STORE_NOT_FOUND: "The store does not exist or is inactive.",
  STORE_VERSION_CONFLICT: "Store settings changed. Refresh and try again.",
  CASH_ADJUSTMENT_DATE_CHANGED:
    "Cash adjustments must use the store’s current business day. Refresh and try again.",
  CASH_SETTLEMENT_DISABLED: "Turn on store cash settlement first.",
  STT_NOT_CONFIGURED:
    "Speech recognition is not configured. Type your request or use phone keyboard dictation.",
  STT_PROVIDER_UNAVAILABLE:
    "Speech recognition is temporarily unavailable. Type your request instead.",
  TIP_MISSING: "Tip amounts were not entered.",
  VALIDATION_FAILED: "Review the form entries and try again.",
  WORK_RECORD_HISTORY_FORBIDDEN: "Employees can view only their own historical records.",
  WORK_RECORD_NOT_FOUND: "The work record was not found.",
  WORK_RECORD_RESTORE_FORBIDDEN: "Only owners and managers can restore deleted records.",
  WORK_RECORD_DELETE_UNDO_UNAVAILABLE: "You can only undo a deletion you just made.",
  WORK_RECORD_VERSION_CONFLICT: "The record changed on another device. Refresh and try again.",
  WORK_RECORD_WRITE_FORBIDDEN: "Employees can edit only the current business date.",
};

export function translateApiError(code: string, message: string, locale: AppLocale): string {
  if (locale === "zh-CN") return message;
  const translated = translateText(message, locale);
  return (
    API_ERROR_ENGLISH[code] ?? (translated === message ? `Request failed (${code}).` : translated)
  );
}
