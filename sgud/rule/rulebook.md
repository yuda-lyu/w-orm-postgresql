# 規則帳本

本檔為套件設計與開發階段之規則帳本,為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.

- 規格來源:`<主控>\dspec\w-orm系列條件語法支援盤點.md` §一.2(系列最低要求①②③)與〈一之一〉〈一之三〉(系列條件白名單,第 33 項);審計 run01 `<主控>\dnow\20261016211321\agent-out\run01-審計回應.md`(下稱「審計」);主控複審 `review\run01-複審.md`(Q1–Q10 裁示);第 33 項全系列審計與方案 `<主控>\dnow\20261017093849\agent-out\run01-審計與方案.md`(下稱「方案」)與其複審 `review\run01-複審.md`(D1–D13 裁示);接線任務 `<主控>\dnow\20261019163524\task.md`(批 1);第 66 項批 1e(字串良構):任務 `<主控>\dnow\20261020172106\task.md`,審計 `…\agent-out\run01-系列審計回應.md`,wsemi 批 0 報告 `…\agent-out\wsemi-run01-修正報告.md`,本批報告 `…\agent-out\批1-postgresql-修正報告.md`(R17). 第 58、76 項(knex 取代 mongo-sql、欄名解析 fail-closed):任務 `<主控>\dnow\20261020084203\task.md`,run01 審計與方案 `…\agent-out\run01-審計與方案.md`,主控複審 `…\review\run01-複審.md`(R1–R13 裁示,本帳本 R12–R16 為其落地).
- 全部測試:`npm test`(`mocha --parallel "test/*.test.mjs" --timeout 180000`;各 api- 檔自建 docker 容器,容器名與對外埠固定登錄於 `test/tools/pgContainer.mjs` 之 `PORTS` 表(8451–8460,綁 127.0.0.1,見 R15),測畢以 `docker rm -f -v` 銷毀,需 docker daemon).單檔:`npx mocha test/<檔> --timeout 180000`.純函數測試(`unit-*`)不需 docker.

## 分冊索引

2026-12-30 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔.新增時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明(規格來源、全部測試之指令)、分冊索引 | — |
| `rulebook_spec.md` | 測試所標註之規格句;S44 起寫於各條規則之內 | S1～S43、W1～W8 |
| `rulebook_find.md` | 支援範圍、`delAll` 與 find 之頂層語意、系列條件白名單;單一擁有者與 IR、運算子白名單之單一來源、order、形狀檢核(`cvOrmFind`)、欄名解析、`lowerFind` 之 IR 契約 | 〈條件(find)之支援範圍〉、R1～R3、R11、R13、R14、〈delAll 與 find 之頂層語意〉、〈系列條件白名單〉 |
| `rulebook_sql.md` | 快取鍵;SQL 產生站點全集;DDL、ON CONFLICT、RETURNING 與主鍵名之識別字檢核與引用;送給 pg 之查詢設定(`pgq`);輸出驗證層(`verifySql`)與 knex 邊界;`createTable` 之欄位型別推定 | R4、R8、R6、R9、R12、R21 |
| `rulebook_pk.md` | 主鍵值;主鍵只讀自有可列舉屬性(主鍵給了而無效之處置見 `rulebook_readable.md` 之 R19) | R5、R10 |
| `rulebook_readable.md` | 不可讀之輸入依原失敗通道拒絕(wsemi `chkReadable`);主鍵給了而無效之處置;對齊輪 A1～A6(S31～S43) | R19 |
| `rulebook_str.md` | 主鍵、寫入資料、opt 不得含孤立代理字元或 NUL(S20～S25) | R17 |
| `rulebook_write.md` | 寫入路徑之值;`insert` 之 `returnList` 逐筆結果以資料庫之判定為準(附 R20、R23 共用之變異結果);工作量與欄數、列數成正比 | R7、R20、R34 |
| `rulebook_row.md` | 值為 `undefined` 之欄、內容相同之判定、欄之取代;一批之列、沒有資料、同批同主鍵;位元組、`Blob`、JSON 欄之陣列;`save` 之 JSON 欄序列化恰一次 | R26～R28、R33 |
| `rulebook_evt.md` | 失敗與事件之回報形狀;`change`、`error` 經 `evEmit` 派發;一列之形狀;檢核通過之值即寫入之值;呼叫當下之快照 | R25、R30～R32、R35 |
| `rulebook_conn.md` | 關閉連線失敗不影響操作之結果;逾時與連線失敗之中斷;決定儲存位置之設定給了而無效者拒絕、名稱依字面使用 | R23、R24、R29 |
| `rulebook_diag.md` | 診斷輸出之單一出口、對外錯誤值之遮罩與站點全集(S26～S30);訊息不回顯呼叫端之輸入 | R18、R22 |
| `rulebook_test.md` | 測試容器與埠;案例表閘門與其最終結果;變異驗證結果(run02);盤點指令總表 | R15、R16、〈案例表閘門最終結果〉、〈變異驗證結果〉、〈盤點指令總表〉 |
| `rulebook_limits.md` | 各項已知限制 | 〈已知限制〉 |
| `rulebook_breaking.md` | 各次不相容變更 | 〈破壞性變更紀錄〉 |
