use crate::storage::StorageError;
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LaunchAtStartupStatus {
    pub supported: bool,
    pub enabled: bool,
    pub mechanism: String,
    pub target_path: Option<String>,
}

pub fn clean_windows_exe_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string()
}

pub fn format_windows_run_command(exe_path: &str) -> String {
    let trimmed = exe_path.trim().trim_matches('"');
    format!("\"{trimmed}\"")
}

fn escape_xml(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub fn build_macos_launch_agent_plist(label: &str, exe_path: &str) -> String {
    let safe_label = escape_xml(label);
    let safe_exe = escape_xml(exe_path);
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{safe_label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>{safe_exe}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
"#
    )
}

pub fn build_linux_desktop_entry(app_name: &str, exe_path: &str) -> String {
    let safe_exe = exe_path.replace('"', "\\\"");
    format!(
        "[Desktop Entry]\nType=Application\nName={app_name}\nExec=\"{safe_exe}\"\nX-GNOME-Autostart-enabled=true\n"
    )
}

#[cfg(target_os = "windows")]
mod platform {
    use super::*;
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    const VALUE_NAME: &str = "BrewPOS";
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    fn legacy_startup_shortcut_path() -> Option<PathBuf> {
        let app_data = std::env::var_os("APPDATA")?;
        Some(
            PathBuf::from(app_data)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
                .join("Startup")
                .join("BrewPOS.lnk"),
        )
    }

    fn query_registry_value() -> Result<Option<String>, StorageError> {
        let output = Command::new("reg")
            .args(["query", RUN_KEY, "/v", VALUE_NAME])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|err| {
                StorageError::QueryFailed(format!(
                    "Không thể kiểm tra cài đặt khởi động Windows Registry: {err}"
                ))
            })?;

        if !output.status.success() {
            return Ok(None);
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        for line in stdout.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with(VALUE_NAME) {
                if let Some(idx) = trimmed.find("REG_SZ") {
                    let val = trimmed[idx + "REG_SZ".len()..].trim();
                    return Ok(Some(val.trim_matches('"').to_string()));
                }
            }
        }
        Ok(Some(String::new()))
    }

    pub fn get_status() -> Result<LaunchAtStartupStatus, StorageError> {
        let reg_val = query_registry_value()?;
        if let Some(target) = reg_val {
            let resolved_target = if target.is_empty() {
                std::env::current_exe()
                    .ok()
                    .map(|p| clean_windows_exe_path(&p))
            } else {
                Some(target)
            };
            return Ok(LaunchAtStartupStatus {
                supported: true,
                enabled: true,
                mechanism: "windows_registry".to_string(),
                target_path: resolved_target,
            });
        }

        if let Some(shortcut) = legacy_startup_shortcut_path() {
            if shortcut.exists() {
                return Ok(LaunchAtStartupStatus {
                    supported: true,
                    enabled: true,
                    mechanism: "windows_startup_folder".to_string(),
                    target_path: Some(shortcut.to_string_lossy().to_string()),
                });
            }
        }

        let current_exe = std::env::current_exe()
            .ok()
            .map(|p| clean_windows_exe_path(&p));
        Ok(LaunchAtStartupStatus {
            supported: true,
            enabled: false,
            mechanism: "windows_registry".to_string(),
            target_path: current_exe,
        })
    }

    pub fn set_enabled(enabled: bool) -> Result<LaunchAtStartupStatus, StorageError> {
        if enabled {
            let exe = std::env::current_exe().map_err(|err| {
                StorageError::QueryFailed(format!(
                    "Không xác định được đường dẫn ứng dụng BrewPOS: {err}"
                ))
            })?;
            let clean_exe = clean_windows_exe_path(&exe);
            let run_cmd = format_windows_run_command(&clean_exe);

            let output = Command::new("reg")
                .args([
                    "add", RUN_KEY, "/v", VALUE_NAME, "/t", "REG_SZ", "/d", &run_cmd, "/f",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|err| {
                    StorageError::QueryFailed(format!(
                        "Không thể ghi Windows Registry để bật khởi động cùng máy tính: {err}"
                    ))
                })?;

            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                return Err(StorageError::QueryFailed(format!(
                    "Không thể bật khởi động cùng máy tính trong Windows Registry: {}",
                    if stderr.is_empty() {
                        "reg add thất bại"
                    } else {
                        &stderr
                    }
                )));
            }

            // Remove legacy Startup shortcut if present so Windows doesn't launch BrewPOS twice.
            if let Some(shortcut) = legacy_startup_shortcut_path() {
                if shortcut.exists() {
                    let _ = std::fs::remove_file(&shortcut);
                }
            }
        } else {
            if query_registry_value()?.is_some() {
                let output = Command::new("reg")
                    .args(["delete", RUN_KEY, "/v", VALUE_NAME, "/f"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output()
                    .map_err(|err| {
                        StorageError::QueryFailed(format!(
                            "Không thể xóa mục khởi động trong Windows Registry: {err}"
                        ))
                    })?;

                if !output.status.success() && query_registry_value()?.is_some() {
                    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                    return Err(StorageError::QueryFailed(format!(
                        "Không thể tắt khởi động cùng máy tính trong Windows Registry: {}",
                        if stderr.is_empty() {
                            "reg delete thất bại"
                        } else {
                            &stderr
                        }
                    )));
                }
            }

            if let Some(shortcut) = legacy_startup_shortcut_path() {
                if shortcut.exists() {
                    std::fs::remove_file(&shortcut).map_err(|err| {
                        StorageError::QueryFailed(format!(
                            "Không thể xóa lối tắt khởi động trong thư mục Startup: {err}"
                        ))
                    })?;
                }
            }
        }

        get_status()
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;

    const AGENT_LABEL: &str = "com.brewpos.terminal";

    fn launch_agent_path() -> Result<PathBuf, StorageError> {
        let home = std::env::var_os("HOME").ok_or_else(|| {
            StorageError::QueryFailed("Không xác định được thư mục HOME trên macOS.".into())
        })?;
        Ok(PathBuf::from(home)
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{AGENT_LABEL}.plist")))
    }

    pub fn get_status() -> Result<LaunchAtStartupStatus, StorageError> {
        let plist_path = launch_agent_path()?;
        let enabled = plist_path.exists();
        let current_exe = std::env::current_exe()
            .ok()
            .map(|p| p.to_string_lossy().to_string());
        Ok(LaunchAtStartupStatus {
            supported: true,
            enabled,
            mechanism: "macos_launch_agent".to_string(),
            target_path: current_exe,
        })
    }

    pub fn set_enabled(enabled: bool) -> Result<LaunchAtStartupStatus, StorageError> {
        let plist_path = launch_agent_path()?;
        if enabled {
            let exe = std::env::current_exe().map_err(|err| {
                StorageError::QueryFailed(format!(
                    "Không xác định được đường dẫn ứng dụng BrewPOS: {err}"
                ))
            })?;
            if let Some(parent) = plist_path.parent() {
                std::fs::create_dir_all(parent).map_err(|err| {
                    StorageError::QueryFailed(format!("Không thể tạo thư mục LaunchAgents: {err}"))
                })?;
            }
            let content = build_macos_launch_agent_plist(AGENT_LABEL, &exe.to_string_lossy());
            std::fs::write(&plist_path, content).map_err(|err| {
                StorageError::QueryFailed(format!("Không thể ghi tệp LaunchAgent: {err}"))
            })?;
        } else if plist_path.exists() {
            std::fs::remove_file(&plist_path).map_err(|err| {
                StorageError::QueryFailed(format!("Không thể xóa tệp LaunchAgent: {err}"))
            })?;
        }
        get_status()
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
mod platform {
    use super::*;

    const DESKTOP_FILE_NAME: &str = "com.brewpos.terminal.desktop";

    fn desktop_entry_path() -> Result<PathBuf, StorageError> {
        let base = if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
            PathBuf::from(xdg)
        } else {
            let home = std::env::var_os("HOME").ok_or_else(|| {
                StorageError::QueryFailed("Không xác định được thư mục HOME trên Linux.".into())
            })?;
            PathBuf::from(home).join(".config")
        };
        Ok(base.join("autostart").join(DESKTOP_FILE_NAME))
    }

    pub fn get_status() -> Result<LaunchAtStartupStatus, StorageError> {
        let entry_path = desktop_entry_path()?;
        let enabled = entry_path.exists();
        let current_exe = std::env::current_exe()
            .ok()
            .map(|p| p.to_string_lossy().to_string());
        Ok(LaunchAtStartupStatus {
            supported: true,
            enabled,
            mechanism: "linux_xdg_autostart".to_string(),
            target_path: current_exe,
        })
    }

    pub fn set_enabled(enabled: bool) -> Result<LaunchAtStartupStatus, StorageError> {
        let entry_path = desktop_entry_path()?;
        if enabled {
            let exe = std::env::current_exe().map_err(|err| {
                StorageError::QueryFailed(format!(
                    "Không xác định được đường dẫn ứng dụng BrewPOS: {err}"
                ))
            })?;
            if let Some(parent) = entry_path.parent() {
                std::fs::create_dir_all(parent).map_err(|err| {
                    StorageError::QueryFailed(format!("Không thể tạo thư mục autostart: {err}"))
                })?;
            }
            let content = build_linux_desktop_entry("BrewPOS", &exe.to_string_lossy());
            std::fs::write(&entry_path, content).map_err(|err| {
                StorageError::QueryFailed(format!("Không thể ghi tệp autostart: {err}"))
            })?;
        } else if entry_path.exists() {
            std::fs::remove_file(&entry_path).map_err(|err| {
                StorageError::QueryFailed(format!("Không thể xóa tệp autostart: {err}"))
            })?;
        }
        get_status()
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos", unix)))]
mod platform {
    use super::*;

    pub fn get_status() -> Result<LaunchAtStartupStatus, StorageError> {
        Ok(LaunchAtStartupStatus {
            supported: false,
            enabled: false,
            mechanism: "unsupported".to_string(),
            target_path: None,
        })
    }

    pub fn set_enabled(_enabled: bool) -> Result<LaunchAtStartupStatus, StorageError> {
        Err(StorageError::ValidationFailed(
            "Hệ điều hành hiện tại chưa hỗ trợ khởi động cùng máy tính.".into(),
        ))
    }
}

pub fn get_status() -> Result<LaunchAtStartupStatus, StorageError> {
    platform::get_status()
}

pub fn set_enabled(enabled: bool) -> Result<LaunchAtStartupStatus, StorageError> {
    platform::set_enabled(enabled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_windows_exe_path_strips_extended_prefix() {
        let p = Path::new(r"\\?\C:\Program Files\BrewPOS\brewpos.exe");
        assert_eq!(
            clean_windows_exe_path(p),
            r"C:\Program Files\BrewPOS\brewpos.exe"
        );

        let normal = Path::new(r"D:\Apps\BrewPOS.exe");
        assert_eq!(clean_windows_exe_path(normal), r"D:\Apps\BrewPOS.exe");
    }

    #[test]
    fn format_windows_run_command_wraps_path_with_spaces_cleanly() {
        assert_eq!(
            format_windows_run_command(r#"  "C:\Program Files\BrewPOS\brewpos.exe"  "#),
            r#""C:\Program Files\BrewPOS\brewpos.exe""#
        );
    }

    #[test]
    fn build_macos_launch_agent_plist_escapes_xml_and_sets_run_at_load() {
        let plist = build_macos_launch_agent_plist(
            "com.brewpos.terminal",
            "/Applications/Brew&POS <Test>.app/Contents/MacOS/BrewPOS",
        );
        assert!(plist.contains("<string>com.brewpos.terminal</string>"));
        assert!(plist.contains("Brew&amp;POS &lt;Test&gt;.app"));
        assert!(plist.contains("<key>RunAtLoad</key>\n  <true/>"));
    }

    #[test]
    fn build_linux_desktop_entry_formats_autostart_entry() {
        let entry = build_linux_desktop_entry("BrewPOS", "/opt/brewpos/brewpos-bin");
        assert!(entry.contains("Type=Application"));
        assert!(entry.contains("Name=BrewPOS"));
        assert!(entry.contains("Exec=\"/opt/brewpos/brewpos-bin\""));
        assert!(entry.contains("X-GNOME-Autostart-enabled=true"));
    }
}
