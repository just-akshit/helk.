//! Native application menu for Helk.

use tauri::{
    menu::{
        AboutMetadata, AboutMetadataBuilder, CheckMenuItemBuilder, Menu, MenuBuilder, MenuEvent,
        MenuItemBuilder, SubmenuBuilder,
    },
    AppHandle, Manager, Runtime,
};

use crate::{files, updater};

const ADD_BOOKS_ID: &str = "file.add_books";
const CLOSE_WINDOW_ID: &str = "file.close";
const QUIT_ID: &str = "app.quit";
const CHECK_UPDATES_ID: &str = "help.check_updates";
const AUTO_UPDATE_ID: &str = "help.auto_update";
const GITHUB_ID: &str = "help.github";
const DEVTOOLS_ID: &str = "view.devtools";

fn about_metadata<R: Runtime>(app: &AppHandle<R>) -> AboutMetadata<'static> {
    AboutMetadataBuilder::new()
        .name(Some("Helk"))
        .version(Some(app.package_info().version.to_string()))
        .authors(Some(vec!["just-akshit".to_string()]))
        .comments(Some(
            "A personal 3D bookshelf and reader for PDFs, EPUBs, and texts.",
        ))
        .copyright(Some("GPL-3.0-only. Upstream Folio © 2026 proclus381."))
        .license(Some("GPL-3.0-only"))
        .website(Some(files::HOMEPAGE))
        .website_label(Some("Helk on GitHub"))
        .credits(Some("Upstream Folio © 2026 proclus381"))
        .build()
}

/// Build Helk's application menu with the persisted update preference reflected
/// in the "Update Automatically" check item.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let add_books = MenuItemBuilder::with_id(ADD_BOOKS_ID, "Add Books…")
        .accelerator("CmdOrCtrl+O")
        .build(app)?;
    let quit = MenuItemBuilder::with_id(QUIT_ID, "Quit Helk")
        .accelerator("CmdOrCtrl+Q")
        .build(app)?;
    let check_updates =
        MenuItemBuilder::with_id(CHECK_UPDATES_ID, "Check for Updates…").build(app)?;
    let auto_update = CheckMenuItemBuilder::with_id(AUTO_UPDATE_ID, "Update Automatically")
        .checked(updater::auto_enabled(app))
        .build(app)?;
    let github = MenuItemBuilder::with_id(GITHUB_ID, "Helk on GitHub").build(app)?;
    let devtools = MenuItemBuilder::with_id(DEVTOOLS_ID, "Toggle Developer Tools")
        .accelerator(if cfg!(target_os = "macos") {
            "CmdOrCtrl+Alt+I"
        } else {
            "Ctrl+Shift+I"
        })
        .build(app)?;

    #[cfg(target_os = "macos")]
    let app_menu = SubmenuBuilder::new(app, "Helk")
        .about(Some(about_metadata(app)))
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
        .build()?;

    let file = {
        let builder = SubmenuBuilder::new(app, "File")
            .item(&add_books)
            .separator();
        #[cfg(target_os = "macos")]
        let builder = builder.item(
            &MenuItemBuilder::with_id(CLOSE_WINDOW_ID, "Close Window")
                .accelerator("CmdOrCtrl+W")
                .build(app)?,
        );
        #[cfg(not(target_os = "macos"))]
        let builder = builder.item(&quit);
        builder.build()?
    };

    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .fullscreen()
        .separator()
        .item(&devtools)
        .build()?;

    let window = {
        let builder = SubmenuBuilder::new(app, "Window").minimize().maximize();
        #[cfg(target_os = "macos")]
        let builder = builder.separator().bring_all_to_front();
        #[cfg(not(target_os = "macos"))]
        let builder = builder.separator().item(
            &MenuItemBuilder::with_id(CLOSE_WINDOW_ID, "Close Window").build(app)?,
        );
        builder.build()?
    };

    let help = {
        let builder = SubmenuBuilder::new(app, "Help")
            .item(&check_updates)
            .item(&auto_update)
            .separator()
            .item(&github);
        #[cfg(not(target_os = "macos"))]
        let builder = builder.separator().about(Some(about_metadata(app)));
        builder.build()?
    };

    let menu = MenuBuilder::new(app);
    #[cfg(target_os = "macos")]
    let menu = menu.item(&app_menu);
    menu.item(&file)
        .item(&edit)
        .item(&view)
        .item(&window)
        .item(&help)
        .build()
}

pub fn handle_menu_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    match event.id().as_ref() {
        ADD_BOOKS_ID => pick_files(app),
        QUIT_ID | CLOSE_WINDOW_ID => close_main_window(app),
        CHECK_UPDATES_ID => updater::check(app.clone(), true),
        AUTO_UPDATE_ID => toggle_auto_update(app),
        GITHUB_ID => files::open_external_if_https(app, files::HOMEPAGE),
        DEVTOOLS_ID => toggle_devtools(app),
        _ => {}
    }
}

fn pick_files<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval("window.helk && window.helk.pickFiles()");
    }
}

/// Closing the main window goes through the page's close-requested handler so
/// pending IndexedDB writes are flushed before the window is destroyed.
fn close_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        if let Err(err) = window.close() {
            eprintln!("[menu] couldn't close the main window: {err}");
            app.exit(0);
        }
    } else {
        app.exit(0);
    }
}

fn toggle_auto_update<R: Runtime>(app: &AppHandle<R>) {
    let checked = app
        .menu()
        .and_then(|menu| menu.get(AUTO_UPDATE_ID))
        .and_then(|item| {
            item.as_check_menuitem()
                .and_then(|check| check.is_checked().ok())
        });
    match checked {
        Some(checked) => updater::set_auto(app, checked),
        None => updater::set_auto(app, !updater::auto_enabled(app)),
    }
}

fn toggle_devtools<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_devtools_open() {
            window.close_devtools();
        } else {
            window.open_devtools();
        }
    }
}
