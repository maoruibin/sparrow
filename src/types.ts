export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  children?: FileEntry[];
}

export interface Settings {
  recentFiles: string[];
  theme?: "system" | "light" | "dark";
}
