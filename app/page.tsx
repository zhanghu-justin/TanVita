import { connection } from "next/server";
import { RefreshButton } from "./refresh-button";

export default async function Home() {
  await connection();

  const requestedAt = new Date();
  const isoTimestamp = requestedAt.toISOString();
  const localTime = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(requestedAt);
  const localDate = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    dateStyle: "full",
  }).format(requestedAt);

  return (
    <main>
      <h1>TanVita</h1>
      <section className="clock" aria-labelledby="clock-title">
        <h2 id="clock-title">服务器时间</h2>
        <div aria-live="polite">
          <time dateTime={isoTimestamp}>{localTime}</time>
          <p>{localDate} · 北京时间</p>
        </div>
        <RefreshButton />
        <p className="hint">每次请求都会从服务器获取新的时间。</p>
      </section>
    </main>
  );
}