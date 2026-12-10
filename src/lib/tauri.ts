import { invoke } from "@tauri-apps/api/core";
import type {
  ContentHit,
  FileContent,
  FileEntry,
  ImageRecord,
  JsonCheck,
  JsonSearchResult,
  PathResolution,
  Settings,
} from "../types";

export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
  // ⌘N 新建独立窗口，返回新窗口 label（win-N）
  newWindow: () => invoke<string>("new_window"),
  openDirectory: (path: string) => invoke<FileEntry>("open_directory", { path }),
  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),
  readTextFiles: (paths: string[]) => invoke<FileContent[]>("read_text_files", { paths }),
  writeTextFile: (path: string, content: string) =>
    invoke<void>("write_text_file", { path, content }),
  createTextFile: (parent: string, name: string, ext?: string) =>
    invoke<string>("create_text_file", { parent, name, ext }),
  isLikelyBinary: (path: string) => invoke<boolean>("is_likely_binary", { path }),
  // Cmd+P 万能打开：解析路径（~ 展开、相对路径基于 base）+ 搜索（Spotlight 文件名 / 全文）
  resolvePath: (input: string, base?: string) =>
    invoke<PathResolution>("resolve_path", { input, base: base ?? null }),
  searchSpotlight: (query: string) => invoke<string[]>("search_spotlight", { query }),
  searchSpotlightContent: (query: string) =>
    invoke<string[]>("search_spotlight_content", { query }),
  // 工作区内容 grep（不依赖 Spotlight 索引，返回行号与片段）
  searchWorkspaceContent: (root: string, query: string) =>
    invoke<ContentHit[]>("search_workspace_content", { root, query }),
  createDirectory: (parent: string, name: string) =>
    invoke<string>("create_directory", { parent, name }),
  renamePath: (path: string, newName: string) =>
    invoke<string>("rename_path", { path, newName }),
  deletePath: (path: string) => invoke<void>("delete_path", { path }),
  getHomeDir: () => invoke<string>("get_home_dir"),
  getTempDir: () => invoke<string>("get_temp_dir"),
  writeBinaryFile: (path: string, dataBase64: string) =>
    invoke<void>("write_binary_file", { path, dataBase64 }),
  readBinaryFile: (path: string) =>
    invoke<string>("read_binary_file", { path }),
  copyFile: (src: string, dst: string) =>
    invoke<void>("copy_file", { src, dst }),
  listImages: () => invoke<ImageRecord[]>("list_images"),
  deleteImage: (id: string) => invoke<void>("delete_image", { id }),
  uploadImageToS3: (
    dataBase64: string,
    mime: string,
    fileName: string,
    sourcePath: string | null
  ) =>
    invoke<ImageRecord>("upload_image_to_s3", {
      dataBase64,
      mime,
      fileName,
      sourcePath,
    }),
  testImageHost: () => invoke<string>("test_image_host"),
  newFileInDir: (dir: string, kind: string) =>
    invoke<string>("new_file_in_dir", { dir, kind }),
  installNewFileServices: (types: string[]) =>
    invoke<void>("install_new_file_services", { types }),
  uninstallNewFileServices: () => invoke<void>("uninstall_new_file_services"),
  // macOS「打开方式」冷启动缓冲：取出（并清空）启动期间暂存的待打开文件路径
  drainPendingOpenFile: () => invoke<string | null>("drain_pending_open_file"),
  // 外部修改监听：全量替换已打开文件列表，变化时后端 emit "file-changed"
  watchFiles: (paths: string[]) => invoke<void>("watch_files", { paths }),
  // ===== JSON 工具（Rust 侧流式实现，不建值树，字面量保真）=====
  formatJson: (content: string, indent: number) =>
    invoke<string>("format_json", { content, indent }),
  checkJsonPath: (path: string) => invoke<JsonCheck>("check_json_path", { path }),
  searchJson: (content: string, query: string, caseSensitive: boolean, isRegex: boolean) =>
    invoke<JsonSearchResult>("search_json", { content, query, caseSensitive, isRegex }),
  // 干净且已保存的文档走这版：Rust 直接读盘，免大内容过 IPC
  searchJsonPath: (path: string, query: string, caseSensitive: boolean, isRegex: boolean) =>
    invoke<JsonSearchResult>("search_json_path", { path, query, caseSensitive, isRegex }),
  // ===== 行为日志 =====
  getLogInfo: () =>
    invoke<{ dir: string | null; today_file: string; keep_days: number; max_entries: number }>(
      "get_log_info"
    ),
  openLogDir: () => invoke<void>("open_log_dir"),
  readRecentLog: (limit?: number) => invoke<string>("read_recent_log", { limit }),
  clearLogs: () => invoke<void>("clear_logs"),
  // 前端事件写进行为日志（Rust 侧自动加 "ui." 前缀），用于排查图片粘贴等 UI 链路
  logEvent: (op: string, data: unknown, project?: string | null) =>
    invoke<void>("log_event", { op, project: project ?? null, data }),
};
