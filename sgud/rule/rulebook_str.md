# 規則帳本:字串良構

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## R17 字串良構(第 66 項批 1e;S20–S25)

- 依據:dspec〈一之三〉9.(使用者裁示 D1、D2、D4;主控裁示 D3、D5–D8);系列審計 `<主控>\dnow\20261020172106\agent-out\run01-系列審計回應.md` §5.2、§6.2(1e)、§8;wsemi 批 0(1.9.24)帳本 R-ORMSTR-01(`chkOrmStr`、`chkOrmData`、`_cvOrmStrCases`);任務 `<主控>\dnow\20261020172106\task.md`,共通要求 `…\review\批1共通要求.md`;建議檔 `建議w-orm-postgresql修正.md`.
- 規則:
  1. **單一擁有者**:良構判定只在 wsemi `chkOrmStr`(單一字串)與 `chkOrmData`(資料走訪);本套件不得有私有複本(原 `cvFind.mjs` 之 `isCleanStr`、孤立代理正則已刪;`unit-wellformed` 掃描 `src`:無 `isCleanStr|isWellFormed|toWellFormed|reLone`、無代理碼元範圍、`chkOrmData` 只在 `WOrmPostgresql.mjs` 且恰 1 處呼叫、`chkOrmStr` 在 `WOrmPostgresql.mjs` 恰 4 處〔`chkName`、`idReasonOf`、`checkKeys` 之孤立代理鍵過濾、`rowErrOf` 之 NUL 頂層鍵前置檢核〕與 `cvWrite.mjs` 恰 2 處〔`cvTable`、`colsOf`〕).
  2. **站點全集**(判準:凡把主鍵值、資料字串/鍵名、儲存位址名稱放進 SQL 或連線字串者皆經檢核;**全數已套**):
     | 站點 | 檢核 | 失敗處置 |
     |---|---|---|
     | 建構 `getName('url'|'db'|'cl')` | `chkOrmStr`(含 NUL;`isestr` 為真者才檢,非字串〔含 `Object('x')`、`new String('x')` 包裝物件,wsemi 1.9.69 起 `isestr` 只收原始值,W-20〕給了而無效,另依 R29 拒絕,故此站點只收原始字串,`not a string` 不可達) | 建構 throw `invalid opt.<名>: <原因>`;url、db、cl 先於 pk 檢核 |
     | `idReasonOf(pkv)`(`checkPk`、`rowErrOf`、`del`) | 空字串→`string is empty`;`chkOrmStr`(含 NUL);undefined→`primary key is missing`;NaN、包裝物件、無效/裝飾 Date、其他物件→`unsupported primary key value` | 見下〈處置矩陣〉 |
     | `rowErrOf(v, c, k, needKeys)` → `chkOrmData(c, {root:'data[k]'})` | insert、insertBulk(`checkData`)、save(前置迴圈)對每筆資料之字串值與鍵名(巢狀、陣列、Map/Set 等) | insert/insertBulk 整批 reject;save 逐筆 |
     | `rowErrOf` 之 NUL 頂層鍵前置檢核 | 寫入欄名(頂層自有可列舉且值非 `undefined` 之鍵)含 NUL:`chkOrmStr`;NUL 不屬共用檢核(`chkOrmData` 預設不檢),但令 extended 協定 Parse 截斷;與 `cvWrite.colsOf` 同判準(該處為縱深) | insert/insertBulk 整批 reject、save 逐筆,訊息 `invalid data key: contains NUL at [data[k].<invalid key>]`(不屬共用詞彙,案例表 `free` 組須此) |
     | `checkKeys`(save `autoInsert:false`) | 資料鍵須為識別字(既有 W2);**含孤立代理之鍵不在此檢**,留給 `chkOrmData` 以固定詞彙回報 | 整批 reject(`invalid data[k]: unsupported column name …`) |
     | `cvWrite.cvTable`(createTable 表名)、`colsOf`(資料鍵,縱深) | `chkOrmStr` | `invalid createTable: invalid table name`、`invalid data key` |
  3. **處置矩陣**(與各函數既有「無效主鍵」同形;統一規格 T6、dspec〈一之三〉9.3):
     | 函數 | 主鍵字串含孤立代理/NUL | 資料字串/鍵名含孤立代理 | 未帶有效主鍵(未給、空字串、型別不符) |
     |---|---|---|---|
     | `insert`、`insertBulk` | 整批 reject,不寫任何一筆,reject 前發 1 次 `error` | 同左 | 同左(T6) |
     | `save` | 該筆 `{n:1,nInserted:0,nModified:0,ok:0,err}`,同批其他筆照常,每筆失敗發 1 次 `error`(原為整批 reject,D5) | 同左 | 整批 reject(T6;只改訊息為不回顯值) |
     | `del` | 該筆 `{n:0,nDeleted:0,ok:0,err}`,其餘照常 | (不涉資料) | 同左 |
     | `selectByPk` | 回 `null` | — | 回 `null` |
     | 建構 | url、db、cl 含孤立代理或 NUL → throw | — | — |
     整批性錯誤以**最小索引**者為準(跨筆、跨類:缺主鍵、欄名不合文法);同一筆內順序:主鍵 → 欄名文法(僅 `autoInsert:false`)→ 資料良構,故良構性問題(逐筆)不遮蔽同一筆之整批性錯誤;含孤立代理之鍵名不走欄名文法檢核(其訊息會帶出鍵名)而走 `chkOrmData` 之 `<invalid key>`.
  4. **檢查之值即使用之值、先於連線**:`cloneDeep` 之後、`new PgClient` 之前檢核。`chkOrmData` 會呼叫存取器(含 `cloneDeep` 保留之繼承可列舉 getter)一次,其副作用不得改動其後實際寫入者,故**資料走訪在另一份獨立檢核複本上進行**(`checkData`:`cloneDeep(v)`;save 前置迴圈:`let c = cloneDeep(v)`;兩份複本由同一時刻之 `v` 得來,其間未執行任何呼叫端程式碼,內容相同);主鍵之有效性直接讀 `v`(`chkOrmStr`、Date 內部槽判定不執行呼叫端程式碼).`save`/`del` 之主鍵於檢核當下以 `pkSnapshot` 快照(Date 重建為新 Date),`save` 逐筆事件(`error`、`change(insert)`)交 `cloneDeep(v)`(寫入複本當下之獨立快照,內容即寫入者),使事件回呼無法經共用參照(輸入物件之共享巢狀物件、Date)改動其後各筆之寫入或刪除.insert/insertBulk 之事件在寫入完成後才發出,不需快照.
  5. **全批失敗免連線**:`save`/`del` 各筆皆已於連線前判定為逐筆失敗者(`needConn` 為假)不建立 `PgClient`,逐筆結果與事件不因資料庫可否連線而異;批次中仍有待處理之筆時連線失敗仍整批 reject(不回部分結果).`createTable` 之表名、主鍵名、樣本物件鍵與樣本物件本身亦於連線之前檢核並組成 DDL(外審 minimax #10;原在連線之後),不合者不連線、發 1 次 `error` 並 reject.
  6. **訊息固定詞彙、不回顯值**:`invalid id: <原因> at [data[<k>].<主鍵名>]`、`invalid data: <原因> at [data[<k>].<路徑>]`(不合格鍵名以 `<invalid key>` 標示)、`invalid opt.<名>: <原因>`;原因取 wsemi(`string contains lone surrogate`、`string contains NUL`、`not a string`)加主鍵專屬之 `primary key is missing`、`string is empty`、`unsupported primary key value`.舊訊息 `invalid data[k].<pk>[<值>]`、`invalid <pk>[<值>]` 已移除(D6).
  7. **不隨 `autoGenPk`**:本套件無此選項(主鍵從不補值);案例表 id/single/val/order 以 `autoGenPk:false` 再跑一輪,結果不變.
  8. 既有資料不遷移(D8;PostgreSQL 以 UTF-8 儲存,過去寫入之孤立代理已被改寫為 U+FFFD,無從還原),README 載明檢出與清除;排序規則弱相等(mssql/Jet)與本套件無關.
- 盤點指令(可重跑;判準括號內為預期):
  - `rg -n "chkOrmStr\(" src` (WOrmPostgresql 4、cvWrite 2)、`rg -n "chkOrmData\(" src` (恰 1)、`rg -n "^import chkOrm" src` (3)
  - `rg -n -i "isCleanStr|isWellFormed|toWellFormed|reLone" src` (空)
  - `rg -n "getName\(" src` (url、db、cl 共 3)
  - `rg -n "rowErrOf\(|checkData\(|pkSnapshot\(|needConn" src/WOrmPostgresql.mjs` (站點全集見上表)
  - `rg -n "emitError\('save', copyForEvent|emitChange\('insert', copyForEvent" src/WOrmPostgresql.mjs` (5 處;R28 S79)
- 測試與指令:
  - `npx mocha test/unit-wellformed.test.mjs --timeout 180000`(不需 docker:案例表 opt 組 48 案、`src` 單一擁有者掃描、死埠下公開 API 之批次索引/事件/免連線/快照、`cvTable` 完整雙引號名稱).
  - `npx mocha test/api-wellformed.test.mjs --timeout 180000`(需 docker,容器 `worm-test-pg66-wellformed`、埠序號 6;逐案套用 wsemi `_cvOrmStrCases`〔API 層 1257 案,PG 為固定欄位後端:`doc` 能力 200 案、`gfs` 150 案略過,第 1 輪執行 907 案;`autoGenPk:false` 輪 id/single/val/order 1038 案,略過 doc 200、gfs 60,執行 778 案;合計略過 610〕+ 本套件特有案:名稱類誤中他表、各類無效主鍵、檢核先於連線、值(良構形態往返、JSONB 巢狀拒收)、save 整批/逐筆分界與批次索引、檢查之值即使用之值〔繼承 getter 副作用、事件共用參照、Date 主鍵〕、全批失敗免連線、雙引號表名 createTable).
  - 既有測試改動:`api-write-safety`(訊息去回顯 10 處、孤立代理主鍵 `save` 改逐筆、孤立代理資料鍵改走共用檢核)、`unit-cvfind`(`isCleanStr` 測試改為對 wsemi `chkOrmStr`)、`test/tools/pgContainer.mjs`(`PORTS` 登錄 `worm-test-pg66-wellformed`:6).
- **修前紅**(未修 `src` 跑新測試;紅集合重算:`node tmp/red/summ.mjs <log> <out.json>` + `node tmp/red/audit-check.mjs`):API 層案例表 1323 格紅(id 105、single 84、val 432、type 48、toctou 3、order 15,另 `autoGenPk:false` 輪 id 105、single 84、val 432、order 15)+ api 特有案 59 格紅 + unit 66 格紅(opt 組 48 案加 8 特有、單一擁有者掃描 4、死埠 API 6;終版測試對 HEAD `src` 重跑:1448 紅/400 綠/610 略過;證據 `…\agent-out\批1-postgresql-evidence\red\`);審計矩陣「修前紅」對照:**值 MANGLE 20**(審計 5 孤立形態〔≈HI_END、LO_END、REV、HI_MID、LO_LEAD〕× 4 寫入路徑〔insert、insertBulk、save 插入、save 更新〕)全數在紅集合內(20/20),`val:*:name:*` 孤立形態共 72 格全紅、良構形態 0 格紅;**名稱類 `cl` 孤立**:HEAD 實測(`tmp/head66/probe-cl.mjs`)高位、低位孤立之 `cl` 實例 `select` 回名為 `t`+U+FFFD 之他表之列、`delAll` 清空該表(2 格誤中);反序(兩個孤立→兩個 U+FFFD)指向不存在之表而由 DB 報錯;審計第 3 格 `cl='t'+U+FFFD` 本身良構、合法指向該表(對照格,修後照常可用);修後三種孤立 `cl` 皆建構 throw `invalid opt.cl: string contains lone surrogate`,他表原封不動(測試 3 格於 HEAD 因建構不 throw 而紅).
- **變異**(`tmp/mut66/run.mjs`、清單 `tmp/mut66/mutants.mjs`,於 `tmp/mut66/work/` 副本逐項改壞 `src`,須先基準 M00 全綠;最終一次完整重跑:59 個變異(M01–M60 去 M43)中 57 個轉紅,基準 M00 全綠;存活 2 個皆經論證為等價或經公開 API 不可達——M51(`save` 之 `pks` 不快照:寫入複本不外流給任何呼叫端程式碼,保留為縱深防禦)、M55(`genInsert` 失敗站點之事件快照:NUL 鍵改於連線前拒收後該站點經公開 API 不可達,只由 `unit-cvwrite` 直測 `colsOf`);歷程:首輪 36 個,外審後新增 23 個(檢核複本獨立 M44/M45、事件快照 M46/M47/M55/M56、Date 快照 M48/M51、免連線 M49/M50、欄名文法優先序 M27/M28/M52/M53/M54、NUL 鍵前置 M57/M58/M60、createTable 前置 M59、複本 M37–M39、主鍵分支 M40–M42);**測試改動後舊錨點會失配,整輪須重跑並確認輸出無 `anchor count` 行**).
- **外審**:sol(`gpt-6.1-sol` max,18.6 分,額度用盡於收尾前〔22:33,`usage_limit_exceeded`〕,報告 (A)–(E) 已寫出)、minimax(`opencode/minimax-m3.1-flash-free` xhigh,58 分,10 條〔中 6、低 4〕,0 誤報)、agy-flash(`gemini-3.8-flash-high`,16.7 分,3 條;Argon 與 agy-opus 開派前額度 100% 故未派);詳見修正報告〈外審評分表〉(共 19 列:sol 5 條加文件精確度註記 1 列、minimax 10 條、flash 3 條;屬實 18、部分屬實 1〔minimax #1〕、誤報 0).採納而改變實作者:檢核複本獨立於寫入複本(sol #1)、事件交獨立快照與 Date 主鍵快照(sol #2)、全批失敗免連線(sol #3)、欄名文法先於資料良構檢核(sol #4)、事件交寫入複本快照而非檢核複本(flash #1)、單元層補死埠 API 斷言(flash #2)、NUL 資料鍵與 `createTable` 引數改於連線前拒收(minimax #1、#10);僅改文件/帳本者:minimax #3、#4、#6、#7、#8 與 sol 之文件精確度註記;未動者:minimax #2、#5、#9(既有行為,見〈已知限制〉).
- 已知限制:
  1. `toJSON`/`toPostgres` 之輸出不檢查(無法不執行呼叫端程式碼而得;wsemi 已知限制 ①),可輸出未檢核字串而被改寫為 U+FFFD.
  2. `String` 包裝物件含成對代理:本批不解包、不改存放形式(主控複審裁示,wsemi 已知限制 ⑧);作為 `opt.url|db|cl` 時拒絕(wsemi 1.9.69 起判斷函數只收原始值,W-20 裁定;與 `5`、`{}`、`''` 同一處理,原為取預設,2026-12-27 依 R29 改為拋錯).
  3. 資料鍵含孤立代理者,即使值為 `undefined` 亦拒收(`chkOrmData` 走訪全部自有可列舉鍵);NUL 鍵維持既有「值非 `undefined` 才檢」,但第 66 項起改於連線前拒收(`rowErrOf`;`genInsert` 之 `colsOf` 為縱深防禦,經公開 API 不可達).
  4. 值之 NUL 不屬共用檢核,由 PostgreSQL 拒收(訊息非共用詞彙);主鍵與位址名稱之 NUL 屬共用檢核(D2、D3 延伸:name 類同拒 NUL,規格只明列孤立代理).
  5. 「兩份複本內容相同」之前提:`cloneDeep` 不執行呼叫端程式碼(自有存取器於第一次 `cloneDeep(input)` 讀一次並轉為資料屬性);若呼叫端於 `cloneDeep` 內以 Proxy trap 等執行有狀態程式碼,屬 wsemi 已知限制 ①(有狀態 getter 須由後端固定,本套件以兩份複本達成).
  6. 成本:每筆多一次 `cloneDeep`(實測 20 欄文件約 9 µs;10 萬筆 +0.9 秒),相對 DB 往返可忽略.
  7. 變異 M51(`save` 之 `pks` 不快照)為等價變異:寫入複本不外流給任何呼叫端程式碼(事件交快照),保留 `pkSnapshot` 為縱深防禦.
  8. 全批失敗免連線:`save`/`del` 在 DB 不可連線時對全無效批次也回逐筆結果(原先為整批連線錯誤 reject).
  9. `chkOrmData` 之走訪(全系列同一規則)含本套件不寫入之繼承可列舉屬性,其含孤立代理者誤拒整筆(共用契約 `type:inherit` 要求,外審 minimax #3);`save` 失敗筆 `n:1`、`del` 失敗筆 `n:0`(各自既有形狀,#7);欄名文法錯誤訊息(`unsupported column name [<名>]`,find/order/save autoInsert:false)仍帶出清除後之欄名,與 `cvOrmFind` 一致(#6).
