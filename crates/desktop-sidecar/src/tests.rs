use super::*;
use crate::memo::{resolve_custom_merge_title, resolve_sidecar_merge_markdown};

#[test]
fn string_param_rejects_missing_or_non_string_values() {
    assert_eq!(
        string_param(&json!({ "name": "EdgeEver" }), "name").unwrap(),
        "EdgeEver"
    );
    assert!(string_param(&json!({}), "name").is_err());
    assert!(string_param(&json!({ "name": 42 }), "name").is_err());
}

#[test]
fn markdown_doc_produces_a_tiptap_document() {
    let document = markdown_doc("# Heading\n\nBody");
    assert_eq!(document.get("type").and_then(Value::as_str), Some("doc"));
    assert!(document
        .get("content")
        .and_then(Value::as_array)
        .map(|nodes| !nodes.is_empty())
        .unwrap_or(false));
}

#[test]
fn content_hash_is_stable_and_content_sensitive() {
    let json = markdown_doc("same").to_string();
    let first = content_hash("same", &json);
    assert_eq!(first, content_hash("same", &json));
    assert_ne!(first, content_hash("different", &json));
}

#[test]
fn merge_title_skips_untitled_sources() {
    assert_eq!(
        resolve_custom_merge_title(["无标题笔记", "  手动标题  ", "另一个标题"]),
        Some("手动标题".to_owned())
    );
    assert_eq!(resolve_custom_merge_title(["无标题笔记", "  "]), None);
}

#[test]
fn merge_content_falls_back_to_stored_text_when_markdown_is_empty() {
    assert_eq!(
        resolve_sidecar_merge_markdown("", "正文仍然存在", r#"{"type":"doc","content":[]}"#)
            .unwrap(),
        "正文仍然存在"
    );
    assert_eq!(
        resolve_sidecar_merge_markdown(
            "**保留格式**",
            "保留格式",
            r#"{"type":"doc","content":[]}"#
        )
        .unwrap(),
        "**保留格式**"
    );
    assert!(resolve_sidecar_merge_markdown(
        "",
        "",
        r#"{"type":"doc","content":[{"type":"image","attrs":{"src":"image.png"}}]}"#
    )
    .is_err());
}

#[test]
fn offline_notebook_trash_saves_subtree_to_trash_and_persists_outbox_across_reopen() {
    let unique = format!(
        "edgeever-sidecar-trash-test-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let root = std::env::temp_dir().join(unique);
    let migrations = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("migrations");

    {
        let database = database::open_database(&root, &migrations).unwrap();
        database
            .execute_batch(
                "INSERT INTO notebooks (id, parent_id, name, sort_order, created_at, updated_at)
                 VALUES
                   ('nb_parent', NULL, 'Parent', 1, '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z'),
                   ('nb_child', 'nb_parent', 'Child', 1, '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z');
                 INSERT INTO memos (id, notebook_id, title, excerpt, tags_json, is_pinned, is_archived, is_deleted, source_memo_ids, merge_source_count, created_at, updated_at)
                 VALUES ('memo_1', 'nb_child', 'Draft note', '', '[]', 0, 0, 0, '[]', 0, '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z');
                 INSERT INTO memo_contents (memo_id, content_json, content_markdown, content_text, content_hash, revision, updated_at)
                 VALUES ('memo_1', '{\"type\":\"doc\",\"content\":[]}', 'initial', 'initial', 'hash-1', 1, '2026-11-30T00:00:00Z');",
            )
            .unwrap();

        memo::update_memo(
            &database,
            &json!({
                "memoId": "memo_1",
                "expectedRevision": 1,
                "expectedContentHash": "hash-1",
                "title": "Draft note",
                "contentMarkdown": "offline unsaved draft",
                "tags": []
            }),
        )
        .unwrap();

        catalog::delete_notebook(&database, &json!({ "notebookId": "nb_parent" }), true).unwrap();

        let active_notebooks = catalog::list_notebooks(&database).unwrap();
        let active_ids: Vec<&str> = active_notebooks["notebooks"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|item| item["id"].as_str())
            .collect();
        assert!(!active_ids.contains(&"nb_parent"));
        assert!(!active_ids.contains(&"nb_child"));

        let trashed_memos = memo::list_memos(&database, &json!({ "trash": true })).unwrap();
        let trashed_memo = trashed_memos["memos"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["id"] == "memo_1")
            .expect("trashed memo should appear in trash");
        assert_eq!(trashed_memo["title"], "Draft note");
    }

    // Reopen the SQLite file to verify outbox durability across client restarts.
    let reopened = database::open_database(&root, &migrations).unwrap();
    let outbox = sync::sync_outbox_list(&reopened, &json!({ "limit": 20 })).unwrap();
    let items = outbox["items"].as_array().unwrap();
    let kinds: Vec<(&str, &str)> = items
        .iter()
        .map(|item| {
            (
                item["kind"].as_str().unwrap(),
                item["entityId"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        kinds,
        vec![("memo.update", "memo_1"), ("notebook.trash", "nb_parent")]
    );
    let trash_ids: Vec<&str> = items[1]["payload"]["notebookIds"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert_eq!(trash_ids, vec!["nb_child", "nb_parent"]);

    drop(reopened);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn rpc_resolves_remapped_temporary_notebook_and_memo_ids() {
    let unique = format!(
        "edgeever-sidecar-remap-rpc-test-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let root = std::env::temp_dir().join(unique);
    let migrations = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("migrations");
    let mut db = database::open_database(&root, &migrations).unwrap();

    let call = |db: &mut Connection, method: &str, params: Value| -> Result<Value, String> {
        let req: rpc::RpcRequest =
            serde_json::from_value(json!({ "id": 1, "method": method, "params": params })).unwrap();
        rpc::handle(req, db, &root, &migrations)
    };

    // 1. Create a local notebook, then sync/ack it to a remote ID.
    let created_nb = call(&mut db, "notebook.create", json!({ "name": "AI Memory" })).unwrap();
    let local_nb_id = created_nb["notebook"]["id"].as_str().unwrap().to_owned();
    assert!(local_nb_id.starts_with("nb_local_"));

    let mut remote_nb = created_nb["notebook"].clone();
    remote_nb["id"] = json!("nb_remote_ai_memory");
    call(
        &mut db,
        "sync.apply",
        json!({
            "changes": [{
                "entityType": "notebook",
                "entityId": "nb_remote_ai_memory",
                "operation": "upsert",
                "notebook": remote_nb
            }]
        }),
    )
    .unwrap();
    let nb_outbox_id: i64 = db
        .query_row(
            "SELECT id FROM _edgeever_sidecar_outbox WHERE kind = 'notebook.create'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    call(
        &mut db,
        "sync.outbox.ack",
        json!({ "id": nb_outbox_id, "remoteNotebook": remote_nb }),
    )
    .unwrap();

    // 2. Caller still holding the stale nb_local_* ID creates a memo.
    // Previously this failed with SQLite FOREIGN KEY constraint failed.
    let created_memo = call(
        &mut db,
        "memo.create",
        json!({
            "notebookId": local_nb_id,
            "title": "AI User Profile",
            "contentMarkdown": "# Profile",
            "tags": ["ai-memory-user"]
        }),
    )
    .unwrap();
    let local_memo_id = created_memo["memo"]["id"].as_str().unwrap().to_owned();
    assert!(local_memo_id.starts_with("memo_local_"));
    assert_eq!(created_memo["memo"]["notebookId"], "nb_remote_ai_memory");

    let outbox = call(&mut db, "sync.outbox.list", json!({ "limit": 10 })).unwrap();
    let memo_create_item = outbox["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["kind"] == "memo.create")
        .expect("memo.create outbox item should exist");
    assert_eq!(
        memo_create_item["payload"]["notebookId"],
        "nb_remote_ai_memory"
    );

    // 3. Sync/ack the created memo to a remote ID, then read & update via stale memo_local_*.
    let mut remote_memo = created_memo["memo"].clone();
    remote_memo["id"] = json!("memo_remote_profile");
    remote_memo["revision"] = json!(1);
    let memo_outbox_id = memo_create_item["id"].as_i64().unwrap();
    call(
        &mut db,
        "sync.outbox.ack",
        json!({ "id": memo_outbox_id, "remoteMemo": remote_memo }),
    )
    .unwrap();

    let fetched = call(&mut db, "memo.get", json!({ "memoId": local_memo_id })).unwrap();
    assert_eq!(fetched["memo"]["id"], "memo_remote_profile");
    assert_eq!(fetched["memo"]["title"], "AI User Profile");

    let updated = call(
        &mut db,
        "memo.update",
        json!({
            "memoId": local_memo_id,
            "expectedRevision": 0,
            "expectedContentHash": created_memo["memo"]["contentHash"],
            "title": "AI User Profile v2",
            "contentMarkdown": "# Profile v2",
            "tags": ["ai-memory-user"]
        }),
    )
    .unwrap();
    assert_eq!(updated["memo"]["id"], "memo_remote_profile");
    assert_eq!(updated["memo"]["title"], "AI User Profile v2");

    // 4. Resetting sync mirror clears remap metadata keys.
    call(&mut db, "sync.bootstrap.prepare", json!({ "reset": true })).unwrap();
    assert_eq!(
        meta_value(&db, &id_remap_key("notebook", &local_nb_id)),
        None
    );
    assert_eq!(meta_value(&db, &id_remap_key("memo", &local_memo_id)), None);

    drop(db);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn reconcile_orphans_heals_valid_local_memo_and_fails_missing_memo() {
    let unique = format!(
        "edgeever-sidecar-reconcile-orphans-test-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let root = std::env::temp_dir().join(unique);
    let migrations = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("migrations");
    let mut db = database::open_database(&root, &migrations).unwrap();

    let call = |db: &mut Connection, method: &str, params: Value| -> Result<Value, String> {
        let req: rpc::RpcRequest =
            serde_json::from_value(json!({ "id": 1, "method": method, "params": params })).unwrap();
        rpc::handle(req, db, &root, &migrations)
    };
    call(
        &mut db,
        "sync.apply",
        json!({
            "changes": [{
                "entityType": "notebook",
                "operation": "upsert",
                "entityId": "nb_remote",
                "notebook": {
                    "id": "nb_remote",
                    "name": "Inbox",
                    "parentId": null,
                    "sortOrder": 0,
                    "isDeleted": false,
                    "createdAt": "2026-12-01T00:00:00.000Z",
                    "updatedAt": "2026-12-01T00:00:00.000Z"
                }
            }]
        }),
    )
    .unwrap();

    let created = call(
        &mut db,
        "memo.create",
        json!({ "notebookId": "nb_remote", "title": "Draft", "contentMarkdown": "Hello" }),
    )
    .unwrap();
    let local_id = created["memo"]["id"].as_str().unwrap().to_owned();
    call(
        &mut db,
        "memo.update",
        json!({ "memoId": local_id, "title": "Draft edited", "contentMarkdown": "Hello world" }),
    )
    .unwrap();
    db.execute(
        "DELETE FROM _edgeever_sidecar_outbox WHERE kind = 'memo.create' AND entity_id = ?1",
        [&local_id],
    )
    .unwrap();

    // Insert a second orphan memo.update whose local memo row no longer exists.
    db.execute(
        "INSERT INTO _edgeever_sidecar_outbox (kind, entity_id, payload_json, status) VALUES ('memo.update', 'memo_local_gone', '{\"memoId\":\"memo_local_gone\",\"contentMarkdown\":\"orphan\"}', 'pending')",
        [],
    )
    .unwrap();

    let reconciled = call(&mut db, "sync.outbox.reconcileOrphans", json!({})).unwrap();
    assert_eq!(reconciled, json!({ "healed": 1, "failed": 1 }));

    let outbox = call(
        &mut db,
        "sync.outbox.list",
        json!({ "limit": 20, "includeConflicts": true }),
    )
    .unwrap();
    let items = outbox["items"].as_array().unwrap();
    assert!(items.iter().any(|item| item["kind"] == "memo.create"
        && item["entityId"] == local_id
        && item["status"] == "pending"));
    let failed_orphan = items
        .iter()
        .find(|item| item["entityId"] == "memo_local_gone")
        .unwrap();
    assert_eq!(failed_orphan["status"], "error");
    assert_eq!(failed_orphan["lastErrorCode"], "memo_not_found");
    assert_eq!(failed_orphan["retryable"], false);

    drop(db);
    let _ = std::fs::remove_dir_all(&root);
}

fn open_migrated_test_database(prefix: &str) -> (std::path::PathBuf, Connection) {
    let root = std::env::temp_dir().join(format!(
        "{prefix}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let migrations = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("migrations");
    (
        root.clone(),
        database::open_database(&root, &migrations).unwrap(),
    )
}

fn listed_memo_ids(value: &Value) -> Vec<String> {
    value["memos"]
        .as_array()
        .unwrap()
        .iter()
        .map(|memo| memo["id"].as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn quick_notes_stay_outside_note_feeds_but_remain_searchable() {
    let (root, database) = open_migrated_test_database("edgeever-quick-note-list-test");
    database
        .execute_batch(
            "INSERT INTO notebooks (id, parent_id, name, sort_order) VALUES
               ('nb_notes', NULL, 'Notes', 1),
               ('nb_hidden', NULL, 'Hidden', 2);",
        )
        .unwrap();

    let note = memo::create_memo(
        &database,
        &json!({
            "notebookId": "nb_notes",
            "title": "Ordinary note",
            "contentMarkdown": "shared word",
            "tags": []
        }),
    )
    .unwrap();
    let quick = memo::create_memo(
        &database,
        &json!({
            "notebookId": "nb_notes",
            "title": "Quick note",
            "contentMarkdown": "shared word",
            "tags": [],
            "isQuickNote": true
        }),
    )
    .unwrap();
    let hidden_quick = memo::create_memo(
        &database,
        &json!({
            "notebookId": "nb_hidden",
            "title": "Hidden quick note",
            "contentMarkdown": "shared word",
            "tags": [],
            "isQuickNote": true
        }),
    )
    .unwrap();
    let note_id = note["id"].as_str().unwrap().to_owned();
    let quick_id = quick["id"].as_str().unwrap().to_owned();
    let hidden_quick_id = hidden_quick["id"].as_str().unwrap().to_owned();
    assert_eq!(quick["isQuickNote"], json!(true));
    assert_eq!(note["isQuickNote"], json!(false));

    // 1) An ordinary notebook feed hides quick notes.
    let notebook_feed = memo::list_memos(&database, &json!({ "notebookId": "nb_notes" })).unwrap();
    assert_eq!(listed_memo_ids(&notebook_feed), vec![note_id.clone()]);

    // 2) The quick feed lists only quick notes and ignores the All Notes
    //    hidden-notebook preference.
    catalog::set_hidden_from_all_notes(&database, "nb_hidden", true).unwrap();
    let quick_feed = memo::list_memos(
        &database,
        &json!({ "scope": "all-notes", "kind": "quick", "sort": "created-asc" }),
    )
    .unwrap();
    let mut quick_ids = listed_memo_ids(&quick_feed);
    quick_ids.sort();
    let mut expected_quick_ids = vec![quick_id.clone(), hidden_quick_id.clone()];
    expected_quick_ids.sort();
    assert_eq!(quick_ids, expected_quick_ids);
    assert!(quick_feed["memos"]
        .as_array()
        .unwrap()
        .iter()
        .all(|memo| memo["isQuickNote"] == json!(true)));

    // 3) `kind: "all"` lists both kinds; the default All Notes feed keeps
    //    quick notes (and the hidden notebook) out.
    let all_kinds = memo::list_memos(
        &database,
        &json!({ "kind": "all", "notebookIds": ["nb_notes", "nb_hidden"] }),
    )
    .unwrap();
    assert_eq!(listed_memo_ids(&all_kinds).len(), 3);
    let default_feed = memo::list_memos(&database, &json!({ "scope": "all-notes" })).unwrap();
    let default_ids = listed_memo_ids(&default_feed);
    assert!(default_ids.contains(&note_id));
    assert!(!default_ids.contains(&quick_id));
    assert!(!default_ids.contains(&hidden_quick_id));

    // 4) A global search without a kind also finds quick notes.
    let searched = memo::list_memos(
        &database,
        &json!({ "scope": "all-notes", "q": "shared word" }),
    )
    .unwrap();
    let searched_ids = listed_memo_ids(&searched);
    for expected in [&note_id, &quick_id, &hidden_quick_id] {
        assert!(
            searched_ids.contains(expected),
            "a global search must include {expected}"
        );
    }
    assert!(searched["memos"]
        .as_array()
        .unwrap()
        .iter()
        .all(|memo| memo["isQuickNote"].is_boolean()));

    // 5) Trash lists both kinds regardless of a kind filter.
    memo::delete_memo(&database, &json!({ "memoId": quick_id.clone() })).unwrap();
    let trash = memo::list_memos(&database, &json!({ "trash": true, "kind": "note" })).unwrap();
    assert_eq!(listed_memo_ids(&trash), vec![quick_id.clone()]);

    // 6) Notebook counts and "last updated" exclude quick notes.
    let notebooks = catalog::list_notebooks(&database).unwrap();
    let notes_notebook = notebooks["notebooks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|notebook| notebook["id"] == json!("nb_notes"))
        .unwrap();
    assert_eq!(notes_notebook["memoCount"], json!(1));
    assert_eq!(notes_notebook["lastMemoUpdatedAt"], note["updatedAt"]);

    drop(database);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn promoting_a_quick_note_moves_and_unmarks_it_in_one_update() {
    let (root, database) = open_migrated_test_database("edgeever-quick-note-promote-test");
    database
        .execute_batch(
            "INSERT INTO notebooks (id, parent_id, name, sort_order) VALUES
               ('nb_notes', NULL, 'Notes', 1),
               ('nb_target', NULL, 'Target', 2);",
        )
        .unwrap();

    let quick = memo::create_memo(
        &database,
        &json!({
            "notebookId": "nb_notes",
            "title": "",
            "contentMarkdown": "promote me",
            "tags": [],
            "isQuickNote": true
        }),
    )
    .unwrap();
    let quick_id = quick["id"].as_str().unwrap().to_owned();
    let empty_feed = memo::list_memos(&database, &json!({ "notebookId": "nb_notes" })).unwrap();
    assert!(listed_memo_ids(&empty_feed).is_empty());

    let promoted = memo::update_memo(
        &database,
        &json!({
            "memoId": quick_id,
            "expectedRevision": 0,
            "expectedContentHash": quick["contentHash"],
            "title": "Promoted note",
            "contentMarkdown": "promote me",
            "tags": [],
            "notebookId": "nb_target",
            "isQuickNote": false
        }),
    )
    .unwrap();
    assert_eq!(promoted["title"], json!("Promoted note"));
    assert_eq!(promoted["notebookId"], json!("nb_target"));
    assert_eq!(promoted["isQuickNote"], json!(false));

    // The note joins its new notebook's ordinary feed in the same write.
    let target_feed = memo::list_memos(&database, &json!({ "notebookId": "nb_target" })).unwrap();
    assert_eq!(listed_memo_ids(&target_feed), vec![quick_id.clone()]);
    let quick_feed = memo::list_memos(&database, &json!({ "kind": "quick" })).unwrap();
    assert!(listed_memo_ids(&quick_feed).is_empty());

    // The queued update carries both fields so the cloud converts it too.
    let payload: String = database
        .query_row(
            "SELECT payload_json FROM _edgeever_sidecar_outbox WHERE kind = 'memo.update' AND entity_id = ?1",
            [&quick_id],
            |row| row.get(0),
        )
        .unwrap();
    let payload: Value = serde_json::from_str(&payload).unwrap();
    assert_eq!(payload["notebookId"], json!("nb_target"));
    assert_eq!(payload["isQuickNote"], json!(false));

    // A later autosave that only carries the document keeps the promotion queued.
    memo::update_memo(
        &database,
        &json!({
            "memoId": quick_id,
            "expectedRevision": 0,
            "expectedContentHash": promoted["contentHash"],
            "title": "Promoted note",
            "contentMarkdown": "promote me once more",
            "tags": []
        }),
    )
    .unwrap();
    let pending_payload: String = database
        .query_row(
            "SELECT payload_json FROM _edgeever_sidecar_outbox WHERE kind = 'memo.update' AND entity_id = ?1",
            [&quick_id],
            |row| row.get(0),
        )
        .unwrap();
    let pending_payload: Value = serde_json::from_str(&pending_payload).unwrap();
    assert_eq!(pending_payload["notebookId"], json!("nb_target"));
    assert_eq!(pending_payload["isQuickNote"], json!(false));
    assert_eq!(
        pending_payload["contentMarkdown"],
        json!("promote me once more")
    );

    drop(database);
    let _ = std::fs::remove_dir_all(&root);
}
