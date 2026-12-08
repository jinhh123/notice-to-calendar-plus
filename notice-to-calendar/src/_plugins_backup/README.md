# _plugins_backup

这里存放已从主应用剥离、**不参与构建**的插件代码。

## knowledge/

原 `src/components/knowledge/KnowledgeView.vue`（知识库卡片视图）。

- 对应路由 `/knowledge` 已删除，侧边栏与控制台入口已清理。
- 该目录不在 `src/router` 的引用图中，Vite 不会打包它。
- 如需恢复：把 `knowledge/` 移回 `src/components/`，恢复 `/knowledge` 路由，
  并修正内部相对导入（`../../modules/storage` 等），再重新接入侧边栏。

## 注意

本目录下的文件不保证能直接编译（相对路径按原位置书写），仅作代码备份。
