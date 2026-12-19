import { useEffect, useRef, useState } from "react";
import {
  CalendarClock,
  Send,
  Webhook,
  Copy,
  KeyRound,
  Trash2,
  X,
  Download,
  Radio,
} from "lucide-react";
import { api, useEditor, type Card, type Run } from "./model";
import "./automation.css";

export const sourceName = { manual: "手动", cron: "定时", webhook: "Webhook" };
type Release = {
  id: string;
  revision: number;
  webhook: boolean;
  cron: string | null;
  zone: string;
  next_due: string | null;
  missed: string | null;
};
type Provider = { id: string; name: string; base: string; secured: boolean };
type Connections = { bases: string[]; items: Provider[] };

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : "请求失败";
}
function when(value: string, zone: string) {
  return new Date(value).toLocaleString("zh-CN", {
    timeZone: zone,
    hour12: false,
  });
}

export function Downloads({ run }: { run: Run }) {
  const url = "/api/runs/" + run.id + "/export/";
  const files = run.snapshot.nodes.filter(
    (n) =>
      n.kind === "export" &&
      run.steps.some((s) => s.node === n.id && s.status === "success"),
  );
  return (
    <div className="downloads">
      {files.map((n) => (
        <a
          key={n.id}
          href={url + (n.format ?? "json") + "?node=" + n.id}
          download
        >
          <Download />
          {n.name}.{n.format ?? "json"}
        </a>
      ))}
      {["json", "txt", "md"].map((ext) => (
        <a
          key={ext}
          href={url + ext}
          download
          aria-label={"下载 " + ext.toUpperCase()}
        >
          {ext.toUpperCase()}
        </a>
      ))}
    </div>
  );
}

export function Automation({
  fid,
  restore,
}: {
  fid: string;
  restore: (id: string, rev: number) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { doc, dirty, save, active } = useEditor();
  const [release, setRelease] = useState<Release | null>(null);
  const [cron, setCron] = useState("0 8 * * *");
  const [enabled, schedule] = useState(false);
  const [zone, setZone] = useState("Asia/Shanghai");
  const [webhook, hook] = useState(false);
  const [rotate, renew] = useState(false);
  const [token, setToken] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [loaded, ready] = useState(false);
  const [copied, copy] = useState(false);
  const requestId = useRef(0);
  const endpoint = "/workflows/" + fid + "/release";
  function hydrate(data: Release | null) {
    setRelease(data);
    schedule(!!data?.cron);
    setCron(data?.cron || "0 8 * * *");
    hook(!!data?.webhook);
    setZone(data?.zone || "Asia/Shanghai");
    renew(false);
  }
  async function load() {
    const id = ++requestId.current;
    ready(false);
    fail("");
    setToken("");
    copy(false);
    try {
      const data = await api<Release | null>(endpoint);
      if (id !== requestId.current) return;
      hydrate(data);
      ready(true);
    } catch (e) {
      if (id === requestId.current) fail(errorMessage(e));
    }
  }
  useEffect(() => {
    void load();
  }, [fid]);
  async function publish(stop = false) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      if (stop && release) {
        await api(endpoint + "?expected=" + release.id, "DELETE");
        hydrate(null);
        setToken("");
      } else {
        await save();
        const current = useEditor.getState().doc!;
        if (current.id !== fid || useEditor.getState().dirty)
          throw Error("草稿正在更新，请稍后重试");
        const { token: secret, ...next } = await api<
          Release & { token: string | null }
        >(endpoint, "POST", {
          revision: current.revision,
          expected: release?.id,
          cron: enabled ? cron : "",
          zone,
          webhook,
          rotate,
        });
        hydrate(next);
        setToken(secret ?? "");
        copy(false);
      }
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  const ahead = release && (dirty || release.revision !== doc?.revision);
  return (
    <>
      <button
        className={"publish " + (ahead ? "ahead" : release ? "live" : "")}
        aria-label="自动化发布"
        title={ahead ? "有未发布修改" : "定时与 Webhook"}
        onClick={() => {
          ref.current?.showModal();
          void load();
        }}
      >
        <Radio />
        <span>
          {ahead
            ? "有未发布修改"
            : release
              ? "已发布 v" + release.revision
              : "自动化发布"}
        </span>
      </button>
      <dialog
        className="automate"
        ref={ref}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => setToken("")}
      >
        <div className="row">
          <span className="glyph">
            <Send />
          </span>
          <div className="grow">
            <strong>自动化发布</strong>
            <small>{doc?.name}</small>
          </div>
          <button
            aria-label="关闭发布面板"
            disabled={busy}
            onClick={() => ref.current?.close()}
          >
            <X />
          </button>
        </div>
        {loaded && (
          <>
            <div className="versionLine">
              草稿 {dirty ? "· 未保存" : "v" + doc?.revision}
              <span>
                {release ? "生效版本 v" + release.revision : "未启用"}
              </span>
            </div>
            <p>
              手动运行使用草稿。只有点击发布，后续自动任务才会使用新版本。关闭浏览器不影响执行，请保持本地服务运行。
            </p>
            <fieldset disabled={busy}>
              <div className="trigger">
                <label className="row">
                  <CalendarClock />
                  定时运行
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => schedule(e.target.checked)}
                  />
                </label>
                {enabled && (
                  <>
                    <div className="schedule">
                      <label>
                        Cron 表达式
                        <input
                          className="mono"
                          value={cron}
                          onChange={(e) => setCron(e.target.value)}
                        />
                      </label>
                      <label>
                        时区
                        <select
                          value={zone}
                          onChange={(e) => setZone(e.target.value)}
                        >
                          <option value="Asia/Shanghai">上海 UTC+8</option>
                          <option value="UTC">UTC</option>
                        </select>
                      </label>
                    </div>
                    <p>
                      分 时 日 月 星期 · 每天 08:00：<code>0 8 * * *</code>
                    </p>
                    {release?.next_due && (
                      <p>
                        生效版下次执行：{when(release.next_due, release.zone)} ·{" "}
                        {release.zone}
                      </p>
                    )}
                    {release?.missed && (
                      <p>
                        上次漏跑始于 {when(release.missed, release.zone)}
                        ，已跳过
                      </p>
                    )}
                  </>
                )}
              </div>
              <div className="trigger">
                <label className="row">
                  <Webhook />
                  本机 Webhook
                  <input
                    type="checkbox"
                    checked={webhook}
                    onChange={(e) => hook(e.target.checked)}
                  />
                </label>
                {webhook && (
                  <>
                    <p>POST · JSON 对象 · Authorization: Bearer &lt;令牌&gt;</p>
                    <code className="hookurl">
                      {location.origin}/hooks/{fid}
                    </code>
                    {release?.webhook && (
                      <label className="row rotate">
                        更新时重置令牌
                        <input
                          type="checkbox"
                          checked={rotate}
                          onChange={(e) => renew(e.target.checked)}
                        />
                      </label>
                    )}
                  </>
                )}
              </div>
            </fieldset>
            {token && (
              <div className="notice">
                <strong>令牌仅显示本次，请立即保存</strong>
                <code className="hookurl" data-testid="hook-token">
                  {token}
                </code>
                <button
                  onClick={async () => {
                    await navigator.clipboard.writeText(token);
                    copy(true);
                  }}
                >
                  <Copy />
                  {copied ? "已复制" : "复制令牌"}
                </button>
              </div>
            )}
            <div className="row actions">
              {ahead && release && (
                <button
                  disabled={busy || !!active}
                  onClick={() => restore(release.id, release.revision)}
                >
                  恢复生效版
                </button>
              )}
              {release && (
                <button
                  className="danger"
                  disabled={busy}
                  onClick={() => {
                    if (confirm("停用全部自动触发并使旧令牌失效？"))
                      void publish(true);
                  }}
                >
                  停用发布
                </button>
              )}
              <div className="grow" />
              <button
                className="primary"
                disabled={
                  busy || (!webhook && !enabled) || (enabled && !cron.trim())
                }
                onClick={() => publish()}
              >
                <Send />
                {release ? "更新发布版" : "发布并启用"}
              </button>
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="failed">
            {error}
          </p>
        )}
        {!loaded && !error && <p>载入发布状态…</p>}
      </dialog>
    </>
  );
}

export function ModelFields({ node }: { node: Card }) {
  const config = useEditor((s) => s.config);
  const [{ items, bases }, setData] = useState<Connections>({
    items: [],
    bases: [],
  });
  const [name, setName] = useState("");
  const [base, setBase] = useState("");
  const [secret, setSecret] = useState("");
  const [open, toggle] = useState(false);
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const { provider, model, value } = node.data;
  const active = items.find((x) => x.id === provider);
  async function load() {
    const data = await api<Connections>("/providers");
    setData(data);
    setBase(data.bases[0] ?? "");
  }
  useEffect(() => {
    load().catch((e) => fail(errorMessage(e)));
  }, []);
  async function change(remove = false) {
    if (remove && !confirm("删除此模型连接？使用它的草稿需要重新配置。"))
      return;
    wait(true);
    fail("");
    try {
      let id = "";
      if (remove) await api("/providers/" + provider, "DELETE");
      else
        id = (
          await api<{ id: string }>("/providers", "POST", {
            base,
            name,
            secret,
          })
        ).id;
      setSecret("");
      setName("");
      toggle(false);
      if (useEditor.getState().selected === node.id && id)
        config("provider", id);
      await load();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <label>
        模型连接
        <select
          value={active?.id ?? ""}
          onChange={(e) => config("provider", e.target.value)}
        >
          <option value="" disabled>
            {provider ? "连接不可用，请重新选择" : "选择已保存的连接"}
          </option>
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · {item.secured ? "已加密" : "无密钥"}
            </option>
          ))}
        </select>
      </label>
      {active && <p>{active.base}</p>}
      <div className="row connect">
        <button
          onClick={() => {
            setSecret("");
            toggle(!open);
          }}
        >
          <KeyRound />
          {open ? "取消添加" : "添加连接"}
        </button>
        <div className="grow" />
        {active && (
          <button
            className="danger"
            title="删除连接"
            disabled={busy}
            onClick={() => change(true)}
          >
            <Trash2 />
          </button>
        )}
      </div>
      {open && (
        <div className="notice">
          {bases.length ? (
            <>
              <label>
                连接名称
                <input
                  value={name}
                  maxLength={80}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                授权地址
                <select value={base} onChange={(e) => setBase(e.target.value)}>
                  {bases.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
              </label>
              <label>
                API Key（可选）
                <input
                  type="password"
                  placeholder="无密钥留空，或至少 8 位"
                  autoComplete="off"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                />
              </label>
              <button
                className="primary"
                disabled={!name.trim() || busy}
                onClick={() => change()}
              >
                保存连接
              </button>
            </>
          ) : (
            <p>
              请在 .env 中添加 AI_BASE_URLS 并重启服务，例如
              http://127.0.0.1:11434/v1。只授权可信模型服务。
            </p>
          )}
        </div>
      )}
      {error && <p className="failed">{error}</p>}
      <label>
        模型名称
        <input
          value={model ?? ""}
          placeholder="服务端提供的模型 ID"
          maxLength={120}
          onChange={(e) => config("model", e.target.value)}
        />
      </label>
      <label>
        提示词
        <textarea
          maxLength={2048}
          value={value}
          onChange={(e) => config("value", e.target.value)}
        />
      </label>
      <p>将渲染后的提示词发送至该连接。运行与调试可能产生费用；不自动重试。</p>
    </>
  );
}
