import { useEffect, useState } from "react";
import type { AdminAnalyticsResponse, AnalyticsCount } from "../contract";
import { adminApi } from "./api";

const DAY_OPTIONS = [7, 30, 90] as const;
const rate = (chats: number, sessions: number) =>
  sessions ? `${Math.round((chats / sessions) * 100)}%` : "—";

const Empty = ({ cols }: { cols: number }) => (
  <tr>
    <td colSpan={cols}>No data yet.</td>
  </tr>
);

function CountTable(props: {
  caption: string;
  keyLabel: string;
  rows: AnalyticsCount[];
  showRate?: boolean;
}) {
  const cols = props.showRate ? 4 : 3;
  return (
    <table>
      <caption>{props.caption}</caption>
      <thead>
        <tr>
          <th scope="col">{props.keyLabel}</th>
          <th scope="col" className="num">
            Sessions
          </th>
          <th scope="col" className="num">
            Chats
          </th>
          {props.showRate && (
            <th scope="col" className="num">
              Chat rate
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {props.rows.length === 0 && <Empty cols={cols} />}
        {props.rows.map((r) => (
          <tr key={r.key}>
            <td>{r.key}</td>
            <td className="num">{r.sessions}</td>
            <td className="num">{r.chats}</td>
            {props.showRate && <td className="num">{rate(r.chats, r.sessions)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Plain tables, no charts. Visitor questions are rendered as text, never as HTML or Markdown.
export function Analytics({ onError }: { onError(err: unknown): void }) {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<AdminAnalyticsResponse | null>(null);

  useEffect(() => {
    let live = true;
    adminApi
      .analytics(days)
      .then((d) => live && setData(d))
      .catch((err) => live && onError(err));
    return () => {
      live = false;
    };
  }, [days, onError]);

  return (
    <div className="adm-an">
      <div className="adm-toggle" role="group" aria-label="Time range">
        {DAY_OPTIONS.map((d) => (
          <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>
            Last {d} days
          </button>
        ))}
      </div>
      <p className="adm-an__note">Days are UTC. Visitors are counted per day, without cookies or stored IPs.</p>
      {!data || data.days !== days ? (
        <p>Loading…</p>
      ) : (
        <>
          <p>
            {data.totals.sessions} sessions · {data.totals.pageviews} page views · {data.totals.chats} chats ·{" "}
            {rate(data.totals.chats, data.totals.sessions)} chat start rate · {data.totals.questions} questions · {data.totals.flags} flags
          </p>
          <table>
            <caption>By day</caption>
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col" className="num">
                  Visitors (per day)
                </th>
                <th scope="col" className="num">
                  Sessions
                </th>
                <th scope="col" className="num">
                  Page views
                </th>
                <th scope="col" className="num">
                  Chats
                </th>
                <th scope="col" className="num">
                  Questions
                </th>
                <th scope="col" className="num">
                  Flags
                </th>
              </tr>
            </thead>
            <tbody>
              {data.byDay.length === 0 && <Empty cols={7} />}
              {data.byDay.map((d) => (
                <tr key={d.day}>
                  <td>{d.day}</td>
                  <td className="num">{d.visitors}</td>
                  <td className="num">{d.sessions}</td>
                  <td className="num">{d.pageviews}</td>
                  <td className="num">{d.chats}</td>
                  <td className="num">{d.questions}</td>
                  <td className="num">{d.flags}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <CountTable caption="Ref tags" keyLabel="Ref" rows={data.refs} showRate />
          <CountTable caption="Referrers" keyLabel="Host" rows={data.referrers} />
          <CountTable caption="Countries" keyLabel="Country" rows={data.countries} />
          <CountTable caption="Cities" keyLabel="City" rows={data.cities} />
          <table>
            <caption>Top questions</caption>
            <thead>
              <tr>
                <th scope="col">Question</th>
                <th scope="col" className="num">
                  Times asked
                </th>
              </tr>
            </thead>
            <tbody>
              {data.topQuestions.length === 0 && <Empty cols={2} />}
              {data.topQuestions.map((q) => (
                <tr key={q.text}>
                  <td>{q.text}</td>
                  <td className="num">{q.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
