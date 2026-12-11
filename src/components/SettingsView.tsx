import { useEffect, useState, type ReactNode } from "react";
import { getVersion } from "@tauri-apps/api/app";
import type { ImageHostConfig, ImageRecord, Settings } from "../types";
import { api } from "../lib/tauri";
import { isMac } from "../lib/platform";
import Icon from "./Icon";
import Toggle from "./Toggle";
import Segmented from "./Segmented";
import appIcon from "../../src-tauri/icons/icon.png";

type Section = "general" | "appearance" | "editor" | "files" | "image" | "logs" | "about";
type Theme = "system" | "light" | "dark";
type OpenMode = "read" | "split" | "edit";
type NewType = "md" | "txt";
type TabSize = "2" | "4";
type ContentWidth = "compact" | "normal" | "wide";
type AutoSaveDelay = "500" | "1000" | "3000";

const NAV: { id: Section; label: string }[] = [
  { id: "general", label: "通用" },
  { id: "appearance", label: "外观" },
  { id: "editor", label: "编辑器" },
  { id: "files", label: "文件" },
  { id: "image", label: "图床" },
  { id: "logs", label: "行为日志" },
  { id: "about", label: "关于" },
];

const NAV_ICONS = {
  general: "monitor",
  appearance: "sun",
  editor: "pencil",
  files: "file",
  image: "image",
  logs: "log",
  about: "book",
} as const;

interface Props {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  onClose: () => void;
  onOpenRecent: (path: string) => void;
}

export default function SettingsView({
  settings,
  onChange,
  onClose,
  onOpenRecent,
}: Props) {
  const [section, setSection] = useState<Section>("general");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [images, setImages] = useState<ImageRecord[]>([]);
  const [copiedImage, setCopiedImage] = useState<string | null>(null);
  const [logInfo, setLogInfo] = useState<{
    dir: string | null;
    today_file: string;
    keep_days: number;
    max_entries: number;
  } | null>(null);
  const [logNotice, setLogNotice] = useState<{ text: string; tone: "success" | "error" } | null>(
    null
  );
  const [logBusy, setLogBusy] = useState(false);
  const [version, setVersion] = useState("");

  useEffect(() => {
    getVersion().then(setVersion).catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (section !== "image") return;
    let cancelled = false;
    api
      .listImages()
      .then((list) => {
        if (!cancelled) setImages(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [section]);

  useEffect(() => {
    if (section !== "logs") return;
    api
      .getLogInfo()
      .then(setLogInfo)
      .catch(() => {});
  }, [section]);

  const defaultOpenMode: OpenMode = settings.defaultOpenMode ?? "read";
  const theme: Theme = settings.theme ?? "system";
  const lineNumbers = settings.lineNumbers ?? true;
  const tabSize: number = settings.tabSize ?? 4;
  const tabSizeValue: TabSize = tabSize === 2 ? "2" : "4";
  const editorWrap = settings.editorWrap ?? true;
  const autoSaveDelay = settings.autoSaveDelay ?? 1000;
  const contentWidth: ContentWidth = settings.contentWidth ?? "normal";
  const plainTextWrap = settings.plainTextWrap ?? true;
  const newFileType: NewType = settings.newFileType ?? "md";
  const menuOn = settings.newFileMenuEnabled ?? false;
  const types: NewType[] = (settings.newFileTypes ?? ["md", "txt"]) as NewType[];

  const toggleType = (t: NewType) => {
    const next = types.includes(t) ? types.filter((x) => x !== t) : [...types, t];
    onChange({ newFileTypes: next });
  };

  const imageHost: ImageHostConfig = settings.imageHost ?? {
    enabled: false,
    provider: "s3",
    region: "",
    endpoint: "",
    accessKeyId: "",
    secretKey: "",
    bucket: "",
    prefix: "img/",
    publicUrlBase: "",
    forcePathStyle: true,
  };

  const updateImageHost = (patch: Partial<ImageHostConfig>) => {
    onChange({ imageHost: { ...imageHost, ...patch } });
  };

  const runImageHostTest = async () => {
    setTesting(true);
    setTestResult(null);
    setCopied(false);
    try {
      const message = await api.testImageHost();
      setTestResult({ ok: true, message });
    } catch (e) {
      setTestResult({ ok: false, message: String(e) });
    } finally {
      setTesting(false);
    }
  };

  const copyTestResult = async () => {
    if (!testResult) return;
    try {
      await navigator.clipboard.writeText(testResult.message);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };

  const refreshImages = async () => {
    try {
      setImages(await api.listImages());
    } catch {
      /* ignore */
    }
  };

  const copyImageUrl = async (img: ImageRecord) => {
    try {
      await navigator.clipboard.writeText(img.url);
      setCopiedImage(img.id);
      window.setTimeout(() => setCopiedImage((v) => (v === img.id ? null : v)), 1500);
    } catch {
      /* ignore */
    }
  };

  const deleteImageRecord = async (id: string) => {
    try {
      await api.deleteImage(id);
      setImages((list) => list.filter((r) => r.id !== id));
    } catch {
      /* ignore */
    }
  };

  const flashLog = (text: string, tone: "success" | "error") => {
    setLogNotice({ text, tone });
    window.setTimeout(() => setLogNotice(null), 1800);
  };

  const openLogsDir = async () => {
    try {
      await api.openLogDir();
    } catch (e) {
      flashLog(String(e), "error");
    }
  };

  const copyLogsPath = async () => {
    try {
      const info = logInfo ?? await api.getLogInfo();
      setLogInfo(info);
      if (!info.dir) {
        flashLog("无法定位日志目录", "error");
        return;
      }
      await navigator.clipboard.writeText(info.dir);
      flashLog("日志路径已复制", "success");
    } catch (e) {
      flashLog(String(e), "error");
    }
  };

  const copyRecentLogs = async () => {
    try {
      const text = await api.readRecentLog(80);
      if (!text) {
        flashLog("还没有日志记录", "error");
        return;
      }
      await navigator.clipboard.writeText(text);
      flashLog("最近日志已复制，可直接粘贴发给作者", "success");
    } catch (e) {
      flashLog(String(e), "error");
    }
  };

  const clearAllLogs = async () => {
    if (!window.confirm("确定清除全部行为日志？删除后不可恢复。")) return;
    setLogBusy(true);
    try {
      await api.clearLogs();
      flashLog("行为日志已清除", "error");
    } catch (e) {
      flashLog(String(e), "error");
    } finally {
      setLogBusy(false);
    }
  };

  return (
    <div className="settings-view" data-tauri-drag-region>
      <div className="settings-topbar" data-tauri-drag-region>
        <button
          className="settings-back"
          onClick={onClose}
          title="返回 (Esc)"
          aria-label="返回"
        >
          ← 返回
        </button>
        <span className="settings-title">设置</span>
      </div>
      <div className="settings-body">
        <aside className="settings-side" data-tauri-drag-region>
          <nav className="settings-nav">
            {NAV.map((n) => (
              <button
                key={n.id}
                className={`settings-nav-item${section === n.id ? " active" : ""}`}
                onClick={() => setSection(n.id)}
              >
                <Icon name={NAV_ICONS[n.id]} size={15} />
                <span>{n.label}</span>
              </button>
            ))}
          </nav>
        </aside>

        <main className="settings-main">
        {section === "general" && (
          <Section title="通用">
            <Row title="默认打开模式" desc="打开 Markdown 文件时的初始视图（纯文本文件始终为编辑）">
              <Segmented<OpenMode>
                value={defaultOpenMode}
                onChange={(v) => onChange({ defaultOpenMode: v })}
                options={[
                  { value: "read", label: "阅读" },
                  { value: "split", label: "分栏" },
                  { value: "edit", label: "源码" },
                ]}
              />
            </Row>
          </Section>
        )}

        {section === "appearance" && (
          <Section title="外观">
            <Row title="主题" desc="跟随系统或手动指定亮暗模式">
              <Segmented<Theme>
                value={theme}
                onChange={(v) => onChange({ theme: v })}
                options={[
                  { value: "system", label: "跟随系统" },
                  { value: "light", label: "亮色" },
                  { value: "dark", label: "暗色" },
                ]}
              />
            </Row>
          </Section>
        )}

        {section === "editor" && (
          <Section title="编辑器">
            <Row title="显示行号" desc="源码编辑时在左侧显示行号">
              <Toggle checked={lineNumbers} onChange={(v) => onChange({ lineNumbers: v })} />
            </Row>
            <Row title="Tab 宽度" desc="按 Tab 键插入的空格数">
              <Segmented<TabSize>
                value={tabSizeValue}
                onChange={(v) => onChange({ tabSize: Number(v) })}
                options={[
                  { value: "2", label: "2" },
                  { value: "4", label: "4" },
                ]}
              />
            </Row>
            <Row title="自动换行" desc="超出窗口宽度时自动折行（关闭则横向滚动）">
              <Toggle checked={editorWrap} onChange={(v) => onChange({ editorWrap: v })} />
            </Row>
            <Row
              title="自动保存"
              desc="停止输入 1 秒后自动写入磁盘（默认开启）。关闭后需手动 ⌘S，标签上的圆点会一直提示未保存"
            >
              <Toggle
                checked={(settings.autoSave ?? "afterDelay") !== "off"}
                onChange={(v) => onChange({ autoSave: v ? "afterDelay" : "off" })}
              />
            </Row>
            {(settings.autoSave ?? "afterDelay") !== "off" && (
              <Row title="自动保存延迟" desc="停止输入多久后保存">
                <Segmented<AutoSaveDelay>
                  value={String(autoSaveDelay) as AutoSaveDelay}
                  onChange={(v) => onChange({ autoSaveDelay: Number(v) })}
                  options={[
                    { value: "500", label: "0.5 秒" },
                    { value: "1000", label: "1 秒" },
                    { value: "3000", label: "3 秒" },
                  ]}
                />
              </Row>
            )}
            <Row title="内容宽度" desc="宽屏模式会尽量占满可用空间，适合长代码；窄屏模式保持居中窄栏">
              <Segmented<ContentWidth>
                value={contentWidth}
                onChange={(v) => onChange({ contentWidth: v })}
                options={[
                  { value: "compact", label: "紧凑" },
                  { value: "normal", label: "正常" },
                  { value: "wide", label: "宽屏" },
                ]}
              />
            </Row>
          </Section>
        )}

        {section === "files" && (
          <Section title="文件">
            <Row title="新建文件默认类型" desc="点击「新建」时创建的文档类型">
              <Segmented<NewType>
                value={newFileType}
                onChange={(v) => onChange({ newFileType: v })}
                options={[
                  { value: "md", label: "Markdown" },
                  { value: "txt", label: "纯文本" },
                ]}
              />
            </Row>
            <Row title="纯文本视图换行" desc="非 Markdown 文件在阅读视图自动折行（关闭则横向滚动）">
              <Toggle checked={plainTextWrap} onChange={(v) => onChange({ plainTextWrap: v })} />
            </Row>
            {isMac && (
              <>
                <Row
                  title="Finder 右键「新建文件」"
                  desc="在 Finder 右键菜单加入「新建文本 / Markdown」（通过快速操作实现）"
                >
                  <Toggle
                    checked={menuOn}
                    onChange={(v) => onChange({ newFileMenuEnabled: v })}
                  />
                </Row>
                <Row
                  title="右键新建类型"
                  desc={menuOn ? "选择右键菜单中出现哪些新建项" : "开启上方开关后可选择"}
                >
                  <div className="settings-checks">
                    <label className="settings-check">
                      <input
                        type="checkbox"
                        checked={types.includes("md")}
                        disabled={!menuOn}
                        onChange={() => toggleType("md")}
                      />
                      <span>Markdown (.md)</span>
                    </label>
                    <label className="settings-check">
                      <input
                        type="checkbox"
                        checked={types.includes("txt")}
                        disabled={!menuOn}
                        onChange={() => toggleType("txt")}
                      />
                      <span>纯文本 (.txt)</span>
                    </label>
                  </div>
                </Row>
                <div className="settings-hint">
                  该功能出现在 Finder 右键的「快速操作」中（macOS 无原生顶层「新建文件」）。
                  首次使用需到「系统设置 → 隐私与安全 → 扩展 → 访达」勾选启用对应项目。
                </div>
              </>
            )}
          </Section>
        )}

        {section === "image" && (
          <Section title="图床">
            <Row
              title="启用图床"
              desc="粘贴图片时自动上传到图床；未启用则保存到文档旁 assets/ 目录"
            >
              <Toggle
                checked={imageHost.enabled}
                onChange={(v) => updateImageHost({ enabled: v })}
              />
            </Row>

            {imageHost.enabled && (
              <>
                <Row title="Endpoint" desc="S3 兼容存储的 API 地址">
                  <input
                    className="settings-input"
                    value={imageHost.endpoint}
                    placeholder="https://s3.bitiful.net"
                    onChange={(e) => updateImageHost({ endpoint: e.target.value })}
                  />
                </Row>
                <Row title="Region">
                  <input
                    className="settings-input"
                    value={imageHost.region}
                    placeholder="cn-north-1"
                    onChange={(e) => updateImageHost({ region: e.target.value })}
                  />
                </Row>
                <Row title="Bucket">
                  <input
                    className="settings-input"
                    value={imageHost.bucket}
                    placeholder="gudong"
                    onChange={(e) => updateImageHost({ bucket: e.target.value })}
                  />
                </Row>
                <Row title="Access Key ID">
                  <input
                    className="settings-input"
                    value={imageHost.accessKeyId}
                    onChange={(e) => updateImageHost({ accessKeyId: e.target.value })}
                  />
                </Row>
                <Row title="secret Key">
                  <input
                    className="settings-input"
                    type="secret"
                    value={imageHost.secretKey}
                    onChange={(e) => updateImageHost({ secretKey: e.target.value })}
                  />
                </Row>
                <Row title="前缀" desc="对象前缀，例如 img/">
                  <input
                    className="settings-input"
                    value={imageHost.prefix}
                    onChange={(e) => updateImageHost({ prefix: e.target.value })}
                  />
                </Row>
                <Row
                  title="访问域名"
                  desc="拼到文件名前，例如 https://gudong.s3.bitiful.net/img/"
                >
                  <input
                    className="settings-input"
                    value={imageHost.publicUrlBase}
                    onChange={(e) => updateImageHost({ publicUrlBase: e.target.value })}
                  />
                </Row>
                <Row title="Path Style" desc="部分 S3 兼容服务需要路径式访问">
                  <Toggle
                    checked={imageHost.forcePathStyle}
                    onChange={(v) => updateImageHost({ forcePathStyle: v })}
                  />
                </Row>
                <div className="settings-row">
                  <div className="settings-row-text">
                    <div className="settings-row-title">连接测试</div>
                    <div className="settings-row-desc">验证 endpoint、密钥与 bucket 是否可用</div>
                  </div>
                  <div className="settings-row-control">
                    <button
                      className="toolbar-btn"
                      onClick={runImageHostTest}
                      disabled={testing}
                    >
                      {testing ? "测试中…" : "测试连接"}
                    </button>
                  </div>
                </div>
                {testResult && (
                  <div className="settings-test-result">
                    <div className={`settings-test-status${testResult.ok ? " ok" : " error"}`}>
                      {testResult.ok ? "成功" : "失败"}
                    </div>
                    <div className="settings-test-message">{testResult.message}</div>
                    <button className="settings-link" onClick={copyTestResult}>
                      {copied ? "已复制" : "复制"}
                    </button>
                  </div>
                )}
              </>
            )}

            <div className="settings-subhead-row">
              <span className="settings-subhead">图床记录</span>
              <button className="settings-link" onClick={refreshImages}>
                刷新
              </button>
            </div>
            <div className="settings-image-list">
              {images.length === 0 && <div className="settings-empty">暂无上传记录</div>}
              {images.map((img) => (
                <div className="settings-image-item" key={img.id}>
                  <img
                    className="settings-image-thumb"
                    src={img.url}
                    alt={img.fileName}
                    loading="lazy"
                  />
                  <div className="settings-image-meta">
                    <div className="settings-image-name">{img.fileName}</div>
                    <div className="settings-image-source" title={img.sourcePath ?? ""}>
                      {img.sourcePath ?? "未关联文章"}
                    </div>
                  </div>
                  <div className="settings-image-actions">
                    <button className="settings-link" onClick={() => copyImageUrl(img)}>
                      {copiedImage === img.id ? "已复制" : "复制链接"}
                    </button>
                    {img.sourcePath && (
                      <button className="settings-link" onClick={() => onOpenRecent(img.sourcePath!)}>
                        打开
                      </button>
                    )}
                    <button className="settings-link danger" onClick={() => deleteImageRecord(img.id)}>
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="settings-hint">
              支持 Bitiful、Cloudflare R2、七牛、阿里 OSS 等 S3 兼容存储。
              配置保存在 ~/.sparrow/config.json（本地明文）。
            </div>
          </Section>
        )}

        {section === "logs" && (
          <Section title="行为日志">
            <div className="settings-row">
              <div className="settings-row-text">
                <div className="settings-row-title">日志目录</div>
                <div className="settings-row-desc">
                  按天归档为 JSONL，单文件最多 {logInfo?.max_entries ?? 500} 条、保留近{" "}
                  {logInfo?.keep_days ?? 7} 天。
                  {logInfo?.dir && (
                    <>
                      <br />
                      {logInfo.dir}
                    </>
                  )}
                </div>
              </div>
              <div className="settings-row-control">
                <button className="toolbar-btn" onClick={openLogsDir}>
                  打开目录
                </button>
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-row-text">
                <div className="settings-row-title">复制 / 清除</div>
                <div className="settings-row-desc">复制最近日志发给作者，便于快速定位问题</div>
              </div>
              <div className="settings-row-control" style={{ display: "flex", gap: 8 }}>
                <button className="toolbar-btn" onClick={copyLogsPath}>
                  复制路径
                </button>
                <button className="toolbar-btn" onClick={copyRecentLogs}>
                  复制最近日志
                </button>
                <button className="toolbar-btn danger" onClick={clearAllLogs} disabled={logBusy}>
                  {logBusy ? "清除中…" : "清除日志"}
                </button>
              </div>
            </div>
            {logNotice && (
              <div className="settings-test-result">
                <div
                  className={`settings-test-status ${
                    logNotice.tone === "success" ? "ok" : "error"
                  }`}
                />
                <div className="settings-test-message">{logNotice.text}</div>
              </div>
            )}
            <div className="settings-hint">
              出现问题时，把「复制最近日志」的内容发给作者，可快速定位。日志保存在
              ~/.sparrow/logs/。
            </div>
          </Section>
        )}

        {section === "about" && (
          <Section title="关于">
            <div className="about-block">
              <img className="about-icon" src={appIcon} alt="Sparrow" width={72} height={72} />
              <div className="about-logo">Sparrow</div>
              <div className="about-version">版本 {version || "…"}</div>
              <div className="about-desc">
                中文名「麻雀」。轻巧的本地纯文本编辑器，完整支持 Markdown。
              </div>
              <div className="about-author">作者：gudong</div>
            </div>
          </Section>
        )}
        </main>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="settings-section">
      <h2 className="settings-section-title">{title}</h2>
      <div className="settings-rows">{children}</div>
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc?: string; children?: ReactNode }) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <div className="settings-row-title">{title}</div>
        {desc && <div className="settings-row-desc">{desc}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}
