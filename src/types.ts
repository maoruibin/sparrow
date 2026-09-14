export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  children?: FileEntry[];
}

/** resolve_path 的返回：展开 ~ 后的绝对路径 + 存在性与类型 */
export interface PathResolution {
  path: string;
  exists: boolean;
  isDir: boolean;
  ext: string | null;
}

/** 工作区内容搜索命中：路径 + 行号 + 该行片段 */
export interface ContentHit {
  path: string;
  lineNo: number;
  snippet: string;
}

/** 文档类型：md 走 Markdown 渲染，text 走纯文本/表格视图，image 只读展示，binary 为不支持预览的占位页 */
export type DocKind = "md" | "text" | "image" | "binary";

/** 工作区里一个已打开的文档（内存管理，不碰磁盘） */
export interface OpenDoc {
  /** 文档唯一 id，等于 path */
  id: string;
  /** 已落盘文件的路径；新建未保存时为 null */
  path: string | null;
  name: string;
  content: string;
  dirty: boolean;
  mode: "read" | "edit";
  kind: DocKind;
}

/** 批量读文件的返回项 */
export interface FileContent {
  path: string;
  content: string;
}

export interface Settings {
  recentFiles: string[];
  theme?: "system" | "light" | "dark";
  /** 侧边栏是否显示（⌘⇧B 开关） */
  sidebarVisible?: boolean;
  /** 持久化的打开文档路径列表（重启恢复） */
  openDocs?: string[];
  /** 上次激活的文档路径 */
  activePath?: string | null;
  /** 上次打开的文件夹路径（重启时恢复左侧文件树） */
  workspaceDir?: string;
  /** 打开文件时的默认模式（仅影响 Markdown；纯文本始终默认编辑） */
  defaultOpenMode?: "read" | "edit";
  /** 纯文本视图换行 */
  plainTextWrap?: boolean;
  /** 编辑器是否显示行号 */
  lineNumbers?: boolean;
  /** 编辑器 Tab 缩进宽度（空格数） */
  tabSize?: number;
  /** 编辑器是否自动换行 */
  editorWrap?: boolean;
  /** 内容区宽度模式：compact 紧凑、normal 正常、wide 宽屏 */
  contentWidth?: "compact" | "normal" | "wide";
  /** 新建文件默认类型 */
  newFileType?: "md" | "txt";
  /** Finder 右键「新建文件」总开关（阶段 C 接通） */
  newFileMenuEnabled?: boolean;
  /** 右键新建的文件类型 */
  newFileTypes?: ("txt" | "md")[];
  /** 图床配置 */
  imageHost?: ImageHostConfig;
}

/** S3 兼容图床配置 */
export interface ImageHostConfig {
  enabled: boolean;
  provider: "s3";
  region: string;
  endpoint: string;
  accessKeyId: string;
  secretKey: string;
  bucket: string;
  prefix: string;
  publicUrlBase: string;
  forcePathStyle: boolean;
}

/** 图片上传记录（相册） */
export interface ImageRecord {
  id: string;
  fileName: string;
  url: string;
  uploadedAt: number;
  sourcePath: string | null;
  size: number;
}
