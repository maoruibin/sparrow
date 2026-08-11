import { invoke } from "@tauri-apps/api/core";
import type { FileEntry, Settings } from "../types";

export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
  openDirectory: (path: string) => invoke<FileEntry>("open_directory", { path }),
  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),
  writeTextFile: (path: string, content: string) =>
    invoke<void>("write_text_file", { path, content }),
  createTextFile: (parent: string, name: string) =>
    invoke<string>("create_text_file", { parent, name }),
  createDirectory: (parent: string, name: string) =>
    invoke<string>("create_directory", { parent, name }),
  renamePath: (path: string, newName: string) =>
    invoke<string>("rename_path", { path, newName }),
  deletePath: (path: string) => invoke<void>("delete_path", { path }),
  getHomeDir: () => invoke<string>("get_home_dir"),
};
