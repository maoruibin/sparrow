export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  children?: FileEntry[];
}

export interface Settings {
  recentFiles: string[];
  theme?: "system" | "light" | "dark";
  /** 侧边栏是否显示（⌘⇧B 开关） */
  sidebarVisible?: boolean;
}
