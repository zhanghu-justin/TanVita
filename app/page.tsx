const signInUrl =
  "https://nl-be-fieldwork-2027-logistics.divinesnow16384.chatgpt.site/signin-with-chatgpt?returnTo=%2F";

export default function Home() {
  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">荷比</div>
          <div><strong>荷比实践</strong><small>2027 寒假海外实践</small></div>
        </div>
        <a className="sidebar-link" href="#page-title"><span aria-hidden="true">▦</span> 全队任务</a>
        <div className="side-heading"><h2>队伍成员</h2></div>
        <div className="sidebar-footer"><span className="sync-dot" aria-hidden="true" />登录后查看队员与进度</div>
      </aside>
      <main>
        <header className="topbar">
          <div className="breadcrumb">实践工作台 <span aria-hidden="true">/</span> <strong>签证准备</strong></div>
        </header>
        <section className="hero" aria-labelledby="page-title">
          <div className="hero-copy">
            <p className="hero-kicker">2027 寒假 · 荷兰与比利时</p>
            <h1 id="page-title">签证准备看板</h1>
            <p>展开任务，查看材料说明与每位队员的进度。</p>
          </div>
          <div className="hero-route" aria-hidden="true">
            <div className="route-point"><i /><span>莱顿</span></div>
            <div className="route-line" />
            <div className="route-point"><i /><span>根特</span></div>
          </div>
        </section>

        <p className="notice">
          请先使用 ChatGPT 登录。
          <a href={signInUrl}>使用 ChatGPT 登录原看板</a>
        </p>
      </main>
    </div>
  );
}
