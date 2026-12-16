# 狀態(現況)

本檔記當前已開發功能之最新狀態(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證),**只記現況、不寫過程**(過程寫入 `sgud/exp/experience.md`);藍圖(程式碼須長成什麼樣)在 `sgud/rule/rulebook.md`.接續工作先讀本檔.

- 套件:`w-orm-postgresql`(版本號與發布由主控處理,本檔不記);相依 `wsemi` `^1.9.113`(目前安裝 1.9.113;`order` 之一般物件判定用 `isPlainObj`,自 1.9.91 起,第 789 項);≥ 1.9.33 起 `getDiagBriefErr` 之 `types` 另以建構子名比對,真驅動 `DatabaseError` 才列為 `DatabaseError`;≥ 1.9.69 起(2026-11-19,W-20:判斷函數只收原始值,字串包裝物件作 `opt.url|db|cl` 與 `5`、`{}`、`''` 同視為未給取預設、不拋錯,見規則帳本 R17 站點表第 1 列與已知限制 2;`unit-wellformed` 斷言實際採用預設).
- 全部測試:`npm test`;各 `api-` 檔自建 docker 容器(`test/tools/pgContainer.mjs` 之 `PORTS` 登錄,埠序號 0–9 已全用〔8 為 `worm-test-pg-clienterr`、9 為 `worm-test-pg-returnlist`,埠 8451–8460〕,再增須擴 `PORT_COUNT`),不動使用者既有容器 `postgresql-worm`、`mssql-worm`.

## 功能現況

| 功能 | 規則帳本 | 測試檔 | 狀態 |
|---|---|---|---|
| find 白名單(wsemi `cvOrmFind` → `lowerFind` IR → knex 建句 + 輸出驗證)、order | R1–R3、R11–R14、R6 | `unit-cvfind`、`unit-sqlbuild`、`unit-irsemantics`、`api-find`、`api-find-whitelist`、`api-matrix` | 完成 |
| **`insert(…, { returnList: true })` 逐筆結果以資料庫判定為準**(**方案 B**,pg1205b,2026-12-15,使用者裁示 1:各批照常送出 `INSERT … ON CONFLICT DO NOTHING`〔語句與 `returnList:false` 逐字相同,無 `RETURNING`〕,以該批 `rowCount` 判定:= 批筆數 → 全 1、= 0 → 全 0〔皆不多送語句〕;任一批為部分插入 → 立即 `ROLLBACK`、新 `BEGIN`、依輸入序逐筆送單列 `INSERT … ON CONFLICT DO NOTHING`,各句 `rowCount`(1/0)為該筆結果,全部成功才 `COMMIT`,結果取自實際提交之交易;失敗皆於 COMMIT 之前 `ROLLBACK` 後 reject〔`rowCount` 不可用為固定訊息 `invalid insert: can not match the inserted rows to the input`,僅此一用途〕;COMMIT 成功後逐筆結果已算定;pg1205 之文字回比方案〔`listOfInserted`、`MAX_MATCH`、`isTextRows`、`pgq` 之 `rowMode`〕已移除,其 M5 五類限制〔型別修飾欄、有損 `::text`、改鍵觸發器等〕隨之消失並轉為一般通過案;**行為改變**:混合批之語句數與輸入筆數同階、語句級觸發器次數隨之而變、第一次交易之列級觸發器與 `nextval` 已先發生〔README 〈Breaking changes〉已載〕;`returnList:false` 之語句與結果不變;主鍵欄型別 × 輸入寫法矩陣 598 格,0 格不符〔pg1205 修前 121 格、舊比對方案 5 案〕) | R20、R8、R7 | `unit-returnlist-seq`(Q1–Q6,假驅動語句序列;Q6:單列有值鍵數逾 65535 於送出該列所在之批之前以固定訊息 `invalid insert: too many columns` reject〔其前已送出之批隨交易 `ROLLBACK`〕,僅 `returnList:true`)、`api-returnlist-pk`(M1 矩陣、M2 併發、M3 觸發器、M4 大批次〔含 1000 欄表之多批混合〕、M5 五案、M7 重做之觸發器行為,真 PostgreSQL)、`api-write-safety`(語句文字:returnList 之 INSERT 與 `returnList:false` 逐字相同、無 `::text`) | **完成(2026-12-15 pg1205b),待主控複審與發布**;README〈`insert` with `returnList: true`〉與〈Breaking changes (per-input result of `insert`, `createTable` types, fixed wording)〉已載 |
| **寫入類函數於資料庫已定案後,連線關閉失敗不再 reject**(pg1205b,2026-12-15,使用者裁示 2:`pgClose(client, mode, done)`,`done` = 該次操作未失敗;失敗改走診斷出口 `diag('client end failed', { mode, ...diag.brief(err) })`,呼叫端得原結果、發 `change`、不發 `error`;涵蓋 createTable、insert、insertBulk、save、del、delAll;讀取類 select、selectByPk 維持 reject;操作已失敗者維持既有〔關閉失敗之錯誤取代原錯誤〕;COMMIT 確認訊息遺失為固有限制,見 README) | R23、R18 站點 22 | `unit-end-after-write`(E1–E5,假驅動;E5:關閉於 settle 之前完成)、`unit-diagerr`(F4 讀 reject、寫 resolve + 一則診斷)、`unit-diaglog`(`diag(` 恰 4 站)、`api-returnlist-pk`(M6,真 PostgreSQL 之真 COMMIT 後關閉失敗) | **完成(2026-12-15 pg1205b),待主控複審與發布**;README〈Breaking changes (no reject after the database has committed)〉已載 |
| **`createTable` 型別推定**(pg1205:int32 外 int64 內〔開區間,不含 ±2^63;`String(-(2**63))` 為 `-9223372036854776000` 逾 int64 下界〕`BIGINT`;逾 int64〔含 ±2^63〕、±Infinity、NaN、非整數 `DOUBLE PRECISION`;真 Date `TIMESTAMPTZ`〔無效 Date 於 createTable 即 `invalid createTable: invalid date value at [i]`〕;ISO 字串須為實際存在之時刻才 `TIMESTAMPTZ`,其餘字串 `TEXT`;BIGINT 讀回為字串) | R21 | `unit-createtable-types`(Y1–Y6)、`api-returnlist-pk`(T1 型別對照真資料庫) | **完成(2026-12-15),待主控複審與發布**;README〈`createTable` column types〉已載 |
| **訊息不回顯呼叫端輸入**(pg1205:`obj[<值>] is not an effective object` → `invalid createTable: sample is not an effective object`;`can not select by find|pk[…]` → `can not select by find|pk`;欄名與運算子名之定位資訊維持) | R22 | `unit-createtable-types`(Y5)、`unit-diagerr`、`unit-readable-align`、`unit-readable-probe`、`test/tools/diagGolden.json`(4 字串改為固定詞彙,意圖內之變化) | **完成(2026-12-15),待主控複審與發布** |
| **`order` 之一般物件判定改用 wsemi `isPlainObj`**(第 789 項,2026-12-01;自寫匯出 `isPlainObject` 已刪;只看原型〔含他 realm〕、不讀 `Symbol.toStringTag`、不觸發 `get`;7 種非常規 `order` 行為改變,見 R3、B58–B60) | R3、R19 已知限制 6、S43 | `unit-cvfind`〈cvOrder: the plain-object judgment is wsemi isPlainObj〉、`unit-readable-align` A2(改斷言)、`api-find-whitelist` S10(陷阱鉤子改為任何讀取) | **完成(2026-12-01),待主控複審與發布**;README〈Breaking changes (`order` judged by its prototype)〉已載 |
| 主鍵值(只讀自有屬性)、寫入路徑、DDL/ON CONFLICT/RETURNING 引用 | R5、R7、R9、R10、R8 | `api-write-safety`、`api-postgresql`、`unit-cvwrite` | 完成 |
| 字串良構(孤立代理、NUL;wsemi `chkOrmStr`/`chkOrmData`) | R17 | `unit-wellformed`、`api-wellformed` | 完成 |
| 測試容器與埠 | R15 | `api-container-cleanup` | 完成 |
| **連線中斷之吸收與交易語句經 `pgq`**(第 162 項:`pgClient(mode)` 建立 client 即掛 `error` 監聽,吸收後經 `diag('client error', { mode, ...diag.brief(e) })` 輸出安全摘要,該次操作以驅動令其後語句 reject 之既有失敗通道回報;`insertBatches` 之 `BEGIN/COMMIT/ROLLBACK` 改 `pgq(…, [])`) | R18 站點 19、R8 | `unit-clienterr`(C1–C4,假驅動)、`api-clienterr`(真後端 + 獨立子行程)、`api-write-safety`(汙染情境 4 案、無字串語句)、`unit-diaglog`(`diag(` 站點恰 4〔pg1205b 增 `client end failed`〕) | **完成(2026-10-31),待主控複審與發布**;README〈Breaking changes (connection interruption, transaction statements)〉已載 |
| **讀取即拋錯之輸入依原失敗通道拒絕;主鍵給了而無效之處置**(第 557 項,2026-11-20;wsemi `chkReadable`〔wsemi ≥ 1.9.70〕:資料容器〔insert/insertBulk/save/del 之 data、createTable 樣本〕、option 與 `option.returnList`、selectByPk 之 pk、order、createTable 之 `cl`/`pk` 引數、建構 opt 與成員,判斷函數回 false 後探針;不可讀者寫入入口與 selectByPk 為 error 事件恰一次〔data 為 null〕後 reject、建構為同步 throw,訊息 `invalid <名稱>: must be a readable value`;可讀而型別不符者不變;型別化主鍵〔number、boolean、真 Date〕照舊有效。**對齊輪(oro557e2,同日)**:A2 存取器拋錯〔建構 `opt.<鍵>`、`option.returnList|autoInsert`、createTable 樣本之成員與陣列 `[0]`〕、A3 複製階段之巢狀不可讀值〔含第 2 份檢核複本;`cloneInput` 單一擁有者〕、`order` 之 symbol 鍵描述子拋錯,一律轉固定詞彙不轉出拋出者之文字;A4 error 事件 `data` 為 null 由 `emitError` 單點判定〔`mkReadErr`/`isReadErr`〕;A1、A5、A6 修前已合,以測試釘住) | R19(S31–S42)、R18 站點 7、8、21(`diag.err` 4、`Promise.reject` 25) | `unit-readable-probe`、`unit-readable-align`(A1~A6)、`unit-pk-given`、`unit-diaglog`(站點計數)、`unit-diagerr`(F5、F6)、`api-write-safety`〈S5〉〈R19〉 | **完成(2026-11-20),待主控複審與發布**;規則一(給了而非字串即拒絕)對本套件之型別化主鍵不適用,主控已裁維持(07:0x,共同規則一第 6 點) |
| **診斷輸出與對外錯誤值遮罩**(wsemi `getDiag`/`getDiagSecrets` 單一擁有,本套件只宣告秘密來源 `opt.url`+連線字串、`codes:['sqlstate']`、`types:['DatabaseError']`、`safeKeys:['mode']`;預設只輸出標籤與摘要,真驅動 `DatabaseError` 之 `errType` 為 `DatabaseError`;reject、`error` 事件之訊息、`save`/`del` 逐筆 `err` 之外來值經驅動接縫 `diag.err` 遮憑證;自身固定詞彙錯誤不遮) | **R18**(S26–S30) | `unit-diaglog`(wsemi 語料 wire 子集接線〔含 C01b:自帶 name 之驅動錯誤〕、選項、單一出口與站點盤點)、`unit-diagerr`(站點矩陣 F1–F6、固定詞彙原樣 O1–O16)、`api-diaglog`(真驅動:PG-R3、後端回顯、`DatabaseError` 類別名嚴格斷言;回傳契約 golden 5 組選項) | **mig-pg 完成(2026-10-29)、第 187 項 a-pg 修正輪完成(2026-10-30);wsemi 1.9.116 語料 wire 案 R28(錯誤持有共用之連線資源,副本內換為 `[Object]`)已登錄為適用(2026-12-17 r28b,只增測試),待主控複審與發布** |

## R18 診斷輸出現況(第 153 項、第 161 項)

- `src/getDiag.mjs` 已刪;實際 console 出口只有 wsemi 之 `getDiag`;本套件之 `diag(` 站點 4 處(`emitChange`/`emitError` 之 catch:`change handler threw`、`error handler threw`;`pgClient` 之 `client error`〔第 162 項〕;`pgClose` 之 `client end failed`〔pg1205b,R23〕),safe 為 `{ mode, ...diag.brief(e) }`,預設 stdout `console.log`;`logDetail:true` 輸出 `console.log(label, 遮罩後細節)`;`funLog(label, safe, detail)` 取代 console.
- 驅動呼叫(`new PgClient`、`connect`、`query`、`end`)經 `pgClient`、`pgConnect`、`pgRun`、`pgEnd` 接縫,外來值於接縫經 `diag.err`(程式碼 4 處);使用端程式碼拋出之值(`cloneDeep`、`createTable` 讀樣本)自第 557 項對齊輪起轉固定詞彙(站點 7、8、21),不經 `diag.err`;本套件自身之固定詞彙錯誤不遮.站點全集與處置見規則帳本 R18 站點表(22 列,無空白格;pg1205b 增站點 22).
- 回傳契約:無憑證之值與修改前相同,`diagGolden.json` 未重產且全綠;含憑證者(PG-R3:畸形網址之 `getaddrinfo ENOTFOUND <片段>`、後端回顯等於密碼之資料值)為預期之行為變化,README〈Breaking changes〉已載.
- README 已含〈Diagnostic output (`logDetail`, `funLog`) and error values〉與〈Breaking changes (diagnostic output and error values)〉;JSDoc 已更新.

## 已知缺口與待辦

- **待主控裁示**:
  1. 回顯呼叫端自身輸入之訊息:pg1205(2026-12-15)已把 `createTable` 之 `obj[<值>] is not an effective object`、`can not select by find|pk[…]` 改為固定詞彙(R22);其餘回顯為 `cvFind`/`cvOrder` 之欄名與運算子名(定位資訊,另案 PG12)與使用端 hook 訊息,目前不遮憑證(屬回傳契約,視為自身訊息);是否也須遮,見帳本 R18 已知限制 1.
  (原第 2 點〔`client.on('error')` 未掛、`BEGIN/COMMIT/ROLLBACK` 不經 `pgq`〕已於第 162 項解決.)
  4. 〔使用者已裁:方案 B,pg1205b 已做〕`insert` returnList 之「以 `RETURNING "pk"::text` 映回輸入序」方案限制(型別修飾欄、有損 `::text`、改鍵觸發器、跨批併發刪除):已改為混合批時 `ROLLBACK` 後逐筆單列 `INSERT … ON CONFLICT DO NOTHING` 以 `rowCount` 判定(R20),五類限制消失、M5 五案轉為一般通過案.
  5. 〔使用者已裁:寫入類於資料庫已定案後關閉連線失敗不 reject,pg1205b 已做〕見 R23;讀取類(select、selectByPk)維持 reject.
- **第 557 項之裁示與待裁示**:
  1. 〔主控已裁:維持〕共同規則一「給了而非字串即拒絕」:本套件無 `autoGenPk`、主鍵欄位型別化,number(非 NaN)、boolean、真 Date 為有效主鍵(README、R5、`api-matrix`),給了而無效者本就全拒(`unsupported primary key value`),故只核實並釘住,未改為「非字串一律拒絕」(改則型別化主鍵全廢);詳見帳本 R19 規則 6.
  2. 〔主控已裁:沿用,第 560 項另議〕`find` 不可讀之訊息沿用 wsemi `cvOrmFind`(`invalid find: an exception was thrown while reading the condition at [find]`),與 `must be a readable value` 措辭不同;`option.autoInsert` 之值不經判斷函數,不探針.
  3. 〔主控已裁:維持現況(2026-12-15 pg1205 派工書:A4 範圍不變,error 事件 `data` 於可讀而無效者仍為呼叫端給的 `arr`)〕A4 之範圍:`createTable` 讀取**可讀而無效**之引數(表名不合、主鍵名不合、欄名不合、樣本非有效物件如 `5`)之整批拒絕,error 事件 `data` 仍為呼叫端給的 `arr`(僅「不可讀」者為 `null`;與 w-orm-lowdb 參考實作 `isReadErr ? null : data` 同形);若須「入口階段一律 null」須另裁(會改既有釘住之 `unit-readable-probe` 〈readable but not a valid sample〉).帳本 R19 已知限制 3、S40.
- 第 162 項之已知限制:驅動只在無進行中語句時於 client 發 `error` 事件(有進行中語句時錯誤交給該語句,本來就不崩潰);監聽輸出走 stdout(與既有二站一致,無 stderr 站),依賴 stderr 內容或「崩潰後由監督程式重啟」之使用端行為會改變(README 已載).
- 發布、版本號由主控處理.

## 範圍外發現(pg1205b 記錄,未改)

- **操作已失敗而關閉連線也失敗**(`isErr` 為 true,`pgClose` 之 `done` 為 false):`finally` 內 `pgEnd` 之失敗取代原錯誤並自函數拋出,其後之 `error` 事件未發出(既有行為;R23 S53,`unit-diagerr` F4、`unit-end-after-write` E2 釘住);是否改為「原錯誤優先、關閉失敗走診斷」屬另案.
- **`save` 之 UPSERT 帶 `RETURNING (xmax = 0)`** 以判定新增或更新,不在 `returnList` 規則範圍(使用者裁示 3),語意與觸發器、並行之關係未評估.
- **`insertBulk` 之單列有值鍵數逾 65535** 仍照送(由 PostgreSQL 拒收),`returnList:false` 之 `insert` 同;只有 `returnList:true` 加固定詞彙守門(R20 S51).
- **舊檔名引用**:`src/cvWrite.mjs` 檔頭與 7 個測試檔(`api-find-whitelist`、`api-find`、`api-wellformed`、`api-write-safety`、`unit-cvfind`、`unit-cvwrite`、`unit-wellformed`)之註解仍寫 `CLAUDE_rulebook.md`(舊制檔名,現為 `sgud/rule/rulebook.md`);本輪只改了 `WOrmPostgresql.mjs` 內一處.
- **`del` 之整批性失敗**(連線之後逐筆建句失敗)只在 `Object.prototype` 被資料型汙染時可達;已由 `unit-end-after-write` E2 釘住(R23 已知限制),無對應之公開錯誤形態需處理.
- **汙染夾具重複**:`Object.prototype.isRawInstance` 之 Date 改寫夾具,本輪集中於 `test/tools/fakePg.mjs` 之 `withDatePollution`(`unit-diagerr` O16、`unit-end-after-write` E2 使用),`unit-sqlbuild` 內仍有一份內嵌之近似實作(未動,屬無關之既有測試);另案併入共用夾具.

## 最近一次驗證

r28b(2026-12-17):wsemi 1.9.116 語料 wire 案 24,R28 補入 `unit-diaglog`(detail+reject 3 案 + adapt 1 案);全套 `npm test` 4492 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較連動跟跑之 4487 / 1 failing 增 5);反向驗證(四接縫之 `diag.err` 換為恆等)R28 之 reject 案 2 紅;未改 `src/`.

第 1205 項 pg1205b(2026-12-15):`insert` returnList 方案 B(混合批 `ROLLBACK` 後逐筆單列 `INSERT … ON CONFLICT DO NOTHING` 以 `rowCount` 判定)與寫入類於資料庫已定案後關閉連線失敗不 reject(R20、R23);全套 `npm test` 連跑 3 次皆 4488 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較 pg1205 之 4402 / 615 增 86 passing、減 5 pending〔`api-returnlist-pk` M5 五案由已知限制轉為通過案〕);主鍵矩陣 598 格修後 0 不符;修前紅(前輪 `src` 搭新測試):`unit-returnlist-seq`+`unit-end-after-write` 71 案中 51 紅、`api-returnlist-pk` 48 案中 15 紅;變異最終輪:自訂 51 項殺 50(存活 A08 等價)、外審導出 8 項殺 7(存活 N06 等價)、機械 156 項殺 153(存活 M076、M077 等價,逾時 M063 重跑被殺);eslint 0 error;private-guard CLEAN;外審 agy `gemini-4-neon-high` 9 條(① codex `gpt-6.2-sol` 額度用盡)皆已處置,其中 F01 推翻首版「`del` 之 `done` 恆真為等價」之判定(整批性失敗可達,已補 E2);報告在主控任務 20261215094500 之 `agent-out/pg1205b-修正報告.md`.

第 1205 項 pg1205(2026-12-15):全套 `npm test` 連跑 3 次皆 4402 passing / 615 pending / 0 failing(quiet-run `--lock`,exit=0;較 pg789 之 4244 / 610 / 0 增 158 passing、5 pending〔`api-returnlist-pk` M5 已知限制 5 案〕);主鍵矩陣 598 格(13 種欄型 × 寫法 × 情境),預言機為「逐筆單列 INSERT 取 rowCount 後 ROLLBACK」並比對結果列表、SQLSTATE 與提交後表內容:修前 121 格不符、修後 0;修前紅(HEAD 之 `src` 搭新測試)`unit-returnlist-seq`+`unit-createtable-types` 125 案中 71 案紅(54 案綠為修前即成立之行為,如 `returnList:false` 之語句序列)、`api-returnlist-pk` T1 之 `g`(`-2^63`)欄紅;變異:全範圍機械變異 371 項殺 357、存活 14(補案 8 重跑轉殺、等價 6 附證據),`--custom` 28/28 殺與第二組 9 項(7 殺、2 預期之等價存活),定向 `--at` 重跑 65 項殺 64(1 等價);eslint 0 error(改動 16 檔);private-guard CLEAN;外審 sol(gpt-6.2-sol)11 條:2 條採納修正(`-2^63` 下界、單列過寬)、1 條部分採納(矩陣收緊)、4 條屬方案固有限制已載已知限制並以 M5 追蹤、其餘不採納或範圍外(見報告);報告在主控任務 20261215071000 之 `agent-out/pg1205-修正報告.md`.

第 789 項 pg789(2026-12-01):wsemi 1.9.90 → 1.9.91;全套 `npm test` 4244 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較 oro557e2 之 4218 增 26 案,皆 `unit-cvfind` 新案);首次全套紅 1 案(`api-find-whitelist` S10 之 `order` 陷阱鉤子綁定 `get`,已改為任何讀取皆觸發);修前紅(修前 `src` 搭現行測試)8 案;變異(拿掉 `isPlainObj` 檢核)21 案紅;eslint 0 error(改動檔);L0e 掃描必修 0、待判讀 0;private-guard CLEAN.報告在主控任務 20261201014100 之 `agent-out/pg789-修正報告.md`.

第 557 項對齊輪 oro557e2(2026-11-20):wsemi 1.9.70;全套 `npm test` 4218 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較 oro557e 之 4071 增 147 案:`unit-readable-align` 144、`unit-readable-probe` 2、`api-write-safety` 1);同一探針 329 格,修前(工作樹快照)對修後 83 格不同(A2 19、A3 64),A1、A4、A5、A6 全部不變(已合);修前紅 114 案(快照 `src` 搭現行測試);變異 67 項 65 殺死、2 等價存活(E22、E11b);eslint 0 error(改動檔);L0e 掃描必修 0、待判讀 0.證據與報告在 `<主控>\dnow\20261120043625\agent-out\oro557e2-修正報告.md`.

第 557 項 oro557e(2026-11-20):wsemi 1.9.70;全套 `npm test` 4071 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較前 3833 增 238 案:`unit-pk-given` 與 `unit-readable-probe` 共 234、`api-write-safety` 〈R19〉 4);修前紅(新測試跑於 HEAD 之 `src`):`unit-readable-probe` 58/113 案紅、`api-write-safety` 〈R19〉 2/4 紅、`unit-pk-given` 0/121 紅(規則一原已合規,釘住用);變異 36 個(規則一 9、規則二 27)35 殺死、1 等價存活(E22);eslint 0 error(改動檔);private-guard CLEAN.證據與報告在 `<主控>\dnow\20261120043625\agent-out\oro557e-修正報告.md`.

第 162 項 pg(2026-10-31):自有相依(wsemi 1.9.33、w-package-tools)已為最新;全套 `npm test` 3833 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較前一次 3775 增 58 案:unit-clienterr 32、api-clienterr 22、汙染 4);修前紅(HEAD 版 src)四檔 48 案紅;變異 11/11 殺死;eslint 0 error(改動檔).證據與報告在 `<主控>\dnow\20261031065406\agent-out\pg-修正報告.md`.

第 187 項 a-pg(2026-10-30):wsemi 1.9.32 → 1.9.33;全套 `npm test` 3775 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0);新增/收緊之 `DatabaseError` 斷言對 1.9.32 紅(unit 1、api 2)、對 1.9.33 綠,變異 `types: []` 5 案紅;eslint 0 error(改動檔).證據與報告在 `<主控>\dnow\20261030184428\agent-out\a-pg-修正報告.md`.

mig-pg(2026-10-29):全套 `npm test` 3773 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0);`unit-diaglog`+`unit-diagerr` 120 案、`api-diaglog` 41 案全綠;eslint 0 error(改動檔);修前紅:unit 66/120、api 7/41;變異 64/64 殺死(1 個僅盤點掃描殺死,行為等價),api 層(挑 8 個)單獨 5/8.證據在 `<主控>\dnow\20261029002013\agent-out\mig-pg-evidence\`,報告 `…\mig-pg-修正報告.md`.
