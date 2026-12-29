import type { Metadata } from "next";

// Public page: no store or session is read, so it renders without signing in. The iOS App links here
// (tech spec 14.2); English comes from lib/i18n.ts like every other page.
export const metadata: Metadata = {
  title: "隐私政策｜Massage note",
  description: "Massage note 收集哪些信息、怎样使用和保存，以及怎样删除账号",
};

const collected = [
  ["手机号", "用来注册和登录，也是你账号的标识。"],
  ["姓名", "显示在你所在的店里；加入店铺时，用来匹配店里已有的员工档案。"],
  ["用户 ID", "系统为你的账号生成的编号，用来关联你在各店的成员身份。"],
  ["密码", "只有设置了密码才会有。我们只保存一串无法还原成密码的摘要。"],
  [
    "店里的记录",
    "记工、收款、小费、工资、礼物卡和支出等，由店里的成员录入，归店铺所有；店里为发送日结短信登记的手机号也在其中。系统还会记录谁在什么时候改了什么。",
  ],
  ["语音", "使用语音输入时录下的声音，只用来转成文字，见下方「录音不会保存」。"],
  ["发送的图片", "随助手消息发送的图片用于识别。我们不保存原图，识别后的回复会留在对话中。"],
  ["助手对话", "你在 AI 助手里输入的问题和得到的回答，保存下来方便你之后接着查看。"],
  [
    "设备会话",
    "登录后保存在设备上的登录凭证（App 放在钥匙串里，网页是浏览器 Cookie），以及语言、上次选择的店铺等设置。网页还会在浏览器里暂存还没保存的记工草稿。",
  ],
  ["网络地址", "为防止滥用，服务器用 IP 地址的哈希值在短时间内统计请求次数，时间段结束后清除。"],
  [
    "微信记工机器人",
    "店里把微信群接入记工机器人后才有：你在群里绑定的微信身份（发送人 ID）和它对应的店里成员身份，以及群里发给机器人的消息和机器人的回复。这些都属于店里的记录。",
  ],
] as const;

const processors = [
  [
    "Cloudflare",
    "线上服务运行在 Cloudflare Workers 上，账号和店里的记录保存在 Cloudflare D1 数据库。",
  ],
  [
    "Firebase Authentication（Google）",
    "发送和核对手机号登录的验证码。登录时可能出现 Google 的人机验证。",
  ],
  ["语音识别", "由 OpenAI 或 MiniMax 把语音转成文字，取决于服务当时的配置。"],
  [
    "AI 助手",
    "你的问题、随消息发送的图片和回答所需的店里记录，经我们自己的服务器转发给 OpenAI 生成回答。",
  ],
  ["短信", "店里开启日结或排工短信后，短信由我们自己的 Mac 通过苹果「信息」发送到员工手机。"],
  [
    "微信记工机器人",
    "店里接入后，群里 @ 机器人的消息经微信（腾讯）传到我们的服务器，机器人的回复也经微信发回群里。没有固定格式的说法交给语言模型理解。",
  ],
  [
    "备份",
    "数据库每晚备份到我们自己的 NAS 存储设备，另有加密的备份保存在我们私有的 Google Drive。备份只用于故障恢复。",
  ],
] as const;

export default function PrivacyPage() {
  return (
    <main className="help-shell privacy-shell">
      <header className="help-hero">
        <div>
          <h1>隐私政策</h1>
          <p className="privacy-updated">最后更新：2026 年 12 月 19 日</p>
          <p>
            Massage note 是按摩店内部使用的记工和账目工具，包括网页版和 iOS
            App。本页说明我们收集哪些信息、为什么收集、保存在哪里，以及怎样删除账号。
          </p>
        </div>
      </header>

      <div className="privacy-sections">
        <section className="help-card" aria-labelledby="privacy-collected">
          <h2 id="privacy-collected">我们收集的信息</h2>
          <dl className="help-facts">
            {collected.map(([name, description]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{description}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="help-card" aria-labelledby="privacy-use">
          <h2 id="privacy-use">为什么使用这些信息</h2>
          <p>
            这些信息只用来提供 App
            的功能：登录、保存和显示店里的记录、计算工资和账目、把语音转成文字、让助手回答问题，以及在店里开启后发送日结和排工短信、在微信群里记工和查询。
          </p>
          <p>
            我们不跟踪你，不投放广告，不出售你的信息，也不拿它做营销。App
            和网页里没有第三方统计或广告组件。
          </p>
        </section>

        <section className="help-card" aria-labelledby="privacy-access">
          <h2 id="privacy-access">谁能看到</h2>
          <p>
            在 App
            和网页里，店里的记录只对这家店的成员开放，按角色决定能看多少：店主和经理可以查看和管理全店；员工可以查看当天的记工，过去营业日的记录和财务只能看自己的。
          </p>
          <p>
            有两种情况，店外的人也可能看到部分记录。一是链接：日结短信里的当日快照链接，以及店主或经理分享的员工结算单链接，不用登录就能打开，有效期内（最长
            14
            天）任何拿到链接的人都能看到其中的收入和记工。二是微信记工机器人：店里接入后，机器人的回复，包括查询结果，会发到那个微信群，群里的人都能看到。
          </p>
          <p>我们不会把你的信息提供给其他人。下面列出的服务商只为提供上述功能处理数据。</p>
        </section>

        <section className="help-card" aria-labelledby="privacy-storage">
          <h2 id="privacy-storage">保存和处理的地方</h2>
          <dl className="help-facts">
            {processors.map(([name, description]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{description}</dd>
              </div>
            ))}
          </dl>
          <p>这些服务商按各自的隐私政策处理经过它们的数据。</p>
        </section>

        <section className="help-card" aria-labelledby="privacy-recordings">
          <h2 id="privacy-recordings">录音不会保存</h2>
          <p>
            录音只用来转成文字，不会保存。App
            里的录音临时文件上传后立即删除；服务器拿到文字后就丢弃录音，不写入数据库。转出的文字会填进输入框，由你决定是否发送。语音识别服务商对上传音频的处理适用它们自己的政策。
          </p>
        </section>

        <section className="help-card" aria-labelledby="privacy-delete">
          <h2 id="privacy-delete">怎样删除账号</h2>
          <p>
            在 iOS App 里打开「我的 →
            删除账号」。网页版目前没有删除入口。如果你还是某家店的店主，要先把店主转给别人或删除这家店。删除不能撤销。
          </p>
          <p>
            删除后，你的登录身份、手机号和密码会删除；各店的记工和账目保留在店里；助手对话记录不删除，但会与你的账号脱钩、匿名保留，任何人都无法再查看。
          </p>
          <p>
            同时，账号上的姓名和未处理的加入店铺申请会清除，你在各店的成员身份会停用并与账号解除关联，所有设备上的登录都会失效。店里为你登记的日结短信号码会从成员资料里清除，之后不再给它发日结短信。你账号的手机号以后可以重新注册，成为一个新账号。
          </p>
          <p>
            以下内容会留在店里，不会修改：店里的操作记录和短信发送记录中出现的这个号码，包括删除账号时留下的成员停用记录；店里接入过微信记工机器人的话，你的微信身份绑定和发给机器人的消息。停用的成员不能再通过机器人记工。删除前已经生成的备份不会逐份修改，只用于故障恢复。
          </p>
        </section>

        <section className="help-card" aria-labelledby="privacy-changes">
          <h2 id="privacy-changes">政策变更</h2>
          <p>内容有变化时，我们会更新本页和顶部的日期。</p>
        </section>
      </div>
    </main>
  );
}
