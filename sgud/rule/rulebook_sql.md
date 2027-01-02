# 規則帳本:SQL 之產生、識別字、DDL 與快取鍵

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## R4 快取鍵

- 規則:`getCacheKey` 由 IR 與正規化後之 order 以 `cvKey` 產生(區分 Date、bigint、Buffer 與字串;NaN、±Infinity 與 null;**忽略 IR 葉節點之來源路徑 `p`**:`{a:1}` 與 `{$and:[{a:1}]}` 同鍵);`select` 於檢核後才查快取;`selectByPk` 之 find 為 `lowerFindEq(pk, v)`,其鍵與 `select({[pk]: v})` 之 IR 相同(共用快取之前提).
- 規則(世代計數,op1534,2026-12-24):`clearCache` 每次遞增 `cacheGen`;`select`、`selectByPk` 於送出查詢之前記下當時之世代,完成時以 `setCache(find, order, data, gen)` 交回,世代已變者不寫入.理由:查詢送出之後、完成之前若有寫入完成並清過快取,該次查得之列可能早於該寫入,放進快取即成為其後每次讀取之舊值.
- 規則(清快取之時點,op1534):寫入函數一律先 `clearCache()` 才發該次之事件;`save`、`del` 逐筆執行語句後、發該筆任何事件(`insert`、`error`)之前亦清一次,令訂閱函數於事件內讀取者得到目前為止之列.逾時而結果不明之寫入同樣清快取(失敗亦清).
- 規則(組數上限,2026-12-29):快取以 `Map` 存放,每個實例至多 100 組(`maxCache`),放入新組而逾此數者移除最早放入者(`Map` 之首鍵);命中者不改變其先後;被移除者下次讀取時重查資料庫.README〈The cache of `select`〉已載.測試:`unit-workload`〈PD1〉.
- 盤點:`rg -n "cacheGen|clearCache\(\)|setCache\(" src/WOrmPostgresql.mjs`(判準:`cacheGen` 之遞增恰 1 處於 `clearCache`;`let gen = cacheGen` 2 處,皆於連線之前;`setCache(` 呼叫 2 處皆帶 `gen`;`clearCache()` 呼叫 8 處:createTable、insert、insertBulk、save 逐筆、save、del 逐筆、del、delAll,各在該處第一個 `emit` 之前).
- 測試:`unit-cvfind`(cvKey)、`api-find` S8(含 selectByPk 與 select 共用快取)、`unit-cache-race`(G1 讀取進行中有寫入完成者不進快取〔2 讀 × 6 寫,另 save 對 selectByPk〕;G2 逐筆事件內之讀取,含語句已執行而回覆遺失者;G3 無寫入穿插者快取照舊;G4 改寫取得之結果〔來自資料庫或快取,含巢狀值〕不影響其後之讀取).

## R8 送給 pg 之查詢設定(pgq;外審 opus F12、Argon F1)

- 規則:select、selectByPk、delAll、del、insert/insertBulk(`insertBatches`,**含其 `BEGIN/COMMIT/ROLLBACK`,第 162 項起**)、save(預讀、UPSERT、UPDATE)、`createTable` 之 DDL,即**所有** `pgRun(client, …)` 之查詢引數一律經 `pgq(text, values)`:設定物件為 **null 原型**(pg 以一般物件讀 `name/rowMode/types/binary/…`,會繼承被汙染之 `Object.prototype`;實測 `Object.prototype.rowMode='array'` 令 select 回陣列列)且 `queryMode:'extended'`(無綁定參數時 pg 預設走 simple protocol,可堆疊多語句;extended 協定由伺服器拒絕多語句,`cannot insert multiple commands into a prepared statement`).交易控制語句 `BEGIN/COMMIT/ROLLBACK` 原為常數字串、刻意不經 `pgq`,**第 162 項改為 `pgq('BEGIN', [])` 等**(原因:字串形式由 pg 內部包成一般物件 `{ text }`,繼承被汙染之 `Object.prototype.name`,實測〔真後端,HEAD 版 src〕`Object.prototype.name='stmt'` 時 BEGIN 被當具名語句,COMMIT 被驅動以 `Prepared statements must be unique - 'stmt' was used for a different statement` 拒絕,insert/insertBulk reject 且無資料寫入;名稱 > 63 字元時另有三行警告經 `console.error` 印到 stderr 並帶出該名稱);`createTable` 之 DDL 自 run03 起亦經 `pgq`(R9;原為無綁定參數之 simple protocol,實測可堆疊建出第二張表).
- 動機(沿革):舊 SQL 產生器對純量值讀 `value[0]`、`value[NaN]`、`value.substring`,純量之原型鏈被塞入**函數**(需程式碼執行權)時可產出無綁定參數且帶第二語句之 SQL;`pgq` 令第二語句不可執行.現改 knex 只建 SQL 並經 `verifySql` 驗證(R12),本條之 `pgq` 仍為縱深防禦(表名等建構設定被置入片段之情形亦不致堆疊執行),不退場.
- 盤點:`rg -n "pgRun\(client," src/WOrmPostgresql.mjs` → 17 處,其中 1 處為接縫定義 `async function pgRun(client, q)`,其餘 **16 處皆 `pgq(`**(`insertBatches` 8:欄位型別查詢(R28,只在有陣列值或位元組值時)、BEGIN、首批 INSERT、重做之 ROLLBACK、第二個 BEGIN、重做之逐筆 INSERT、COMMIT、`catch` 之 ROLLBACK;`createTable` 1、select 1、selectByPk 1、save 之預讀/UPSERT/UPDATE 3、del 1、delAll 1).判準:`rg -n "pgRun\(client," src/WOrmPostgresql.mjs | rg -v "pgq\(|async function pgRun"` 之結果須為空;`client.query(` 程式碼僅 1 處(`pgRun`,R18 單一接縫).
- 測試:`api-write-safety`〈statements use a null-prototype extended-protocol query config〉(堆疊語句被拒、`rowMode`/`name` 汙染無影響;第 162 項新增 4 案:`name` 短、`name` > 63 字元〔斷言無 stderr 警告〕、`rowMode`、`queryMode` 汙染下 insert/insertBulk 之 BEGIN/COMMIT/ROLLBACK 成功與失敗路徑皆不受影響,失敗路徑斷言整批回滾;後兩案為對照組,HEAD 亦綠)與〈more input shapes found by review round 3〉(stub `pg.Client.prototype.query`,斷言 9 個站點〔含 `createTable`〕之設定物件皆 null 原型且 `queryMode==='extended'`,**無任何字串形式之語句**〔BEGIN/COMMIT 亦為設定物件,各 2 筆〕;變異「某站點退回 `client.query(text, values)`」會紅);`unit-clienterr` C4(假驅動:`pgRun(client,` 呼叫之第二引數恆 `pgq(`、成功與失敗路徑送給驅動之 BEGIN/COMMIT/ROLLBACK 皆 null 原型且 `queryMode==='extended'`).變異 MT1–MT4(BEGIN/COMMIT/ROLLBACK 各自退回字串、BEGIN 改一般物件)皆被殺死.

## R6 SQL 產生站點全集(第 58 項後;盤點:`rg -n "buildSelect\(|buildDelete\(|lowerFindEq\(" src/WOrmPostgresql.mjs`;`rg -n "mongo" src package.json toolg` 須為空)

| 站點(函數) | 型式 | 輸入來源 | 處置 |
|---|---|---|---|
| insertBatches(insert、insertBulk) | 手寫參數化 INSERT(`genInsert`) | 呼叫端資料值與資料鍵 | R7(W1) |
| insertBatches 之欄位型別查詢 | 固定句 `select * from <表> limit 0`,表名經 `quoteTable`,無參數 | `opt.cl` | R28(只在某列之第一層欄位值為陣列或位元組值時送出,於 BEGIN 之前) |
| select | `buildSelect(cl, ir, order)` | 呼叫端 find、order | `cvFind`、`cvOrder`(R1),建句早於 `new PgClient`(R12) |
| selectByPk | `buildSelect(cl, lowerFindEq(pk, v))` | 主鍵值 | `checkPk`(R5) |
| save 預讀 | `buildSelect(cl, lowerFindEq(pk, v))` | 主鍵值 | `checkPk`(R5) |
| save 插入或更新(autoInsert) | 手寫參數化 INSERT … ON CONFLICT(`genUpsert`) | 呼叫端資料值與資料鍵 | R7(W1)、R26 |
| save 更新(autoInsert:false) | 手寫參數化 UPDATE(`genUpdate`),欄名、主鍵名 `quoteKey`,表別名固定 `"$t"`、更新前之列 `"$o"` | 呼叫端資料值與資料鍵 | R7(W2)、R26 |
| del | `buildDelete(cl, lowerFindEq(pk, v))` | 主鍵值 | `checkPk`(R5) |
| delAll | `buildDelete(cl, ir)` | 呼叫端 find | `cvFind`(R1),建句早於 `new PgClient`(R12) |

(原 `ninOk` 建構時自檢與 `qry`/`sqlOf` 包裝已隨 mongo-sql 移除.)

## R9 DDL、ON CONFLICT、RETURNING 與主鍵名:識別字檢核 + 一律雙引號引用(原 T3;run03;W4–W7)

- 規則:凡把**呼叫端或建構設定**提供之名稱(資料鍵、`createTable` 之表名/欄名鍵/pk、`opt.pk`)放進 SQL 文字者,一律 ①先檢核 ②以雙引號引用(內含雙引號加倍),且帶這類文字之語句一律經 `pgq`;不得以 `${名稱}` 直接內插.
  - `createTable`:`genSqlForCreateTable` 於任何語句送出之前檢核——表名經 `cvTable`(未含 `"` 者以 `.` 分段後每段須為 PG 未引號識別字形 `^[\p{L}_][\p{L}\p{M}\p{N}_$]*$`,擋空白/連字號/分號/關鍵字〔如 `IF NOT EXISTS t`、`TEMP t`、`t (a int)`〕等 DDL 片段;含 `"` 者須為完整雙引號名稱;兩者之 `quoteTable` 結果須全由雙引號識別字以 `.` 相接而成,且各段名稱 ≤63 bytes〔R29 S88〕,否則 reject;擋 `"` 破壞引號、`->1; …`/`::型別` 等會被原樣輸出之尾巴)、欄名鍵與 pk 為識別字(`isColumnName`,同 find 欄名文法,含 63 bytes 與系統欄名拒收;`Infinity` 自第 58 項起為合法欄名)、樣本物件須至少有一個自有可列舉鍵(`iseobj` 以 for..in 判定而含繼承鍵,原可建出零欄表)、主鍵名須為樣本之鍵(2026-12-29;`invalid createTable: the primary key must be a key of the sample`,排在其餘各原因之後;原建出沒有主鍵之表,其上之 `insert`、`save` 皆因無唯一約束而失敗;測試:`unit-createtable-types`〈Y7〉);不合者 `Error('invalid createTable: …')`,整批 reject、發 1 次 `error` 事件、訊息不回顯值.欄名以 `quoteKey` 引用(與 `genInsert` 同函數),型別為固定常數集合(`getValueType`),不含呼叫端字串;DDL 經 `pgq`.
  - **大小寫折疊之相容影響**:`createTable` 原以未引號識別字建欄,PG 折為小寫(`{userName:1}` 得欄 `username`),而 insert/save/find/order 皆以雙引號引用欄名(`"userName"`,不折疊),故含大寫之鍵在 HEAD 即「建得出欄卻寫不進、查不到」;今 `createTable` 同樣引用,欄名與其餘路徑逐字一致(`{userName:1}` 得欄 `userName`).唯一受影響之用法:建表時用含大寫之範例物件、其後 insert/save/find 卻全用小寫鍵(原可運作,今小寫鍵對不上 `userName` 而由 PG 回報欄不存在);補救為範例物件改用小寫鍵.全小寫之鍵與既有 129 案不受影響.
  - `ON CONFLICT`(`save` 另給別名而帶 `WHERE`,見 R26):由 `genConflict(pk, row)` 產生——`ON CONFLICT ("pk") DO UPDATE SET "k" = EXCLUDED."k", …`,更新欄 = `row` 之自有可列舉鍵中「值非 `undefined` 且非 pk」者(與 `genInsert` 之欄單同一函數 `colsOf`,故 `EXCLUDED."k"` 必指 INSERT 欄單內之欄,不會把未列於欄單之欄清成預設值);無可更新欄 → `DO NOTHING`;資料鍵經 `colsOf` 檢核 NUL/孤立代理字元(W7);`colsOf` 與 `genInsert` 取值皆為「自有**可列舉**屬性」(`Object.keys` / `propertyIsEnumerable`,外審 Argon F-4:取值原用 `hasOwnProperty` 會讀到自有不可列舉屬性).`insert` 之 `ON CONFLICT ("pk") DO NOTHING`(`insertBulk` 不帶 `ON CONFLICT` 與 `RETURNING`)亦同函數.
  - `RETURNING`:`insertBatches`(`insert`、`insertBulk`)不帶 `RETURNING`(pg1205b 起 `insert(…, {returnList:true})` 以逐筆 `rowCount` 判定,見 R20,原 `RETURNING "pk"::text` 已移除);僅 `save` 之 UPSERT 帶 `RETURNING (xmax = 0)`(固定片段,不含呼叫端名稱),其 UPDATE 帶內容是否改變之比對(欄名經 `quoteKey`,R26).
  - `opt.pk`:建構時 `isColumnName` 檢核,不合即 `throw new Error('invalid opt.pk: …')`(非字串/空字串仍採預設 `'time'`,既有).pk 為識別字故 `get(v, pk)` 不致被 lodash 解讀為路徑.
  - INSERT 資料鍵含 NUL/孤立代理字元:`colsOf` 拋 `Error('invalid data key: contains NUL or an unpaired surrogate')`(原:NUL 在 extended 協定 Parse 被 C 字串截斷,得協定層錯誤 `insufficient data left in message`;孤立代理字元經 UTF-8 變 U+FFFD 而寫入他欄).值為 `undefined` 之鍵不被寫入故不檢.
- 不在本規則範圍:`opt.cl`(建構設定之表名)仍視為可信,不另檢核(`cvTable` 只用於 `createTable` 之呼叫端表名);`opt.cl` 含 `"` 者由 `quoteTable` 原樣使用(視為呼叫端自負之 SQL 片段,不經 `verifySql` 之詞彙驗證).完整雙引號表名(如 `'"Po_Q"'`)作為 `opt.cl` 時,**自第 58 項起 select/selectByPk/save/del/delAll 皆可用**(C7;舊版因 mongo-sql 輸出 `""Po_Q""."time"` 而僅 insert 可用);`createTable` 表名不限段數(`db.schema.table` 於同庫合法):三段以上由 PG 回報(跨庫參照不支援、`improper qualified name`,以字串 reject 且訊息含該名),無注入面,維持不收窄(外審 Argon F-3,部分屬實).
- 盤點:`rg -n "\$\{(pkName|key|tableName|cl)\}" src/WOrmPostgresql.mjs | rg -v "Error\(|err:"` 應無結果(名稱不得直接內插進 SQL 文字;僅錯誤訊息模板〔`idErrOf` 之 `invalid id: … at [data[k].<pk>]`〕例外,第 66 項起現為 1 行);`rg -n "client\.query\(" src/WOrmPostgresql.mjs | rg -v "pgq\(|BEGIN|COMMIT|ROLLBACK"` 應無結果(含 `createTable`);判準:SQL 文字中的每個名稱皆來自 `quoteKey`/`quoteTable`/`cvTable`(已先檢核者;`mongoSql.quoteObject` 已隨 mongo-sql 移除).
- 測試:`api-write-safety` T3 區塊(`createTable` 堆疊/引用/表名、ON CONFLICT 引號與 `undefined`、pk 名建構檢核、NUL 資料鍵、站點 stub 9 處)、`unit-cvwrite`(`genConflict`、`cvTable`、`isColumnName`、`genInsert` 資料鍵檢核).

## R12 輸出驗證層(verifySql)與 knex 邊界(第 58 項;S17)

- 規則:`buildSql.mjs` 之 `out()` 編譯 knex builder 後必經 `verifySql(text, values, head, ir, order)`:①文字以預期表頭 `<verb> <quoteTable(表)> as "$t"` 逐字開頭(表名片段為建構設定之信任輸入,不經詞彙驗證);②其餘部分須能被詞法表完整消耗(空白、`"識別子"`、`$n`、運算子 `= != <> > >= < <= ( ) ,`、英文單字;數字字面值、單引號字串、註解、分號、`::`、`->` 一律不認);③詞彙**序列**須與由 IR 與 order 導出之期望序列逐一相等(欄名、運算子、and/or 連接詞及位置、`is [not] null`、`in (…)`、括號對及位置);④`$n` 自 1 連續遞增且個數 = `values.length`;⑤`values` 與由 IR 推得之值序列逐一全等(Date 比時間值)且每個值為純量.不符 → `Error('invalid find|order: internal statement check failed (statement check): … at [find|order]')`(差異落在 order 子句者前綴為 invalid order),於連線之前拋出.
- 建句途中任何例外(含 knex 內部 `TypeError`)轉為固定訊息 `… (statement check): the statement could not be built at […]`,本模組與發射器所拋之 `invalid find|order` 原樣保留;不洩漏 knex 內部訊息.
- **不改動全域原型**(主控 R2 裁示:不採 `withCleanProto`):knex 內部以一般物件承載 limit/schema/only/distinct/returning… 並讀取其繼承值,`Object.prototype` 被資料型汙染時其 SQL 可能靜默改變或拋錯;本套件以 `verifySql` 對整條語句全文做序列比對,使結果恆為「與無汙染相同」或「fail-closed reject」,絕無第三種.knex 實例於模組載入時建立(早於任何執行期汙染),設定為 null 原型、不給 connection(不建連線池,行程可自然結束).
- 內部函式一律**位置參數**(`buildSelect(table, ir, order)`),不用選項物件解構(呼叫端自己的物件字面量也會讀到繼承值).表名以佔位詞 `"$tbl$"` 建 builder 並於編譯後換回 `quoteTable(table)`(knex 的 raw 對 `?`、`.`、`as` 另有解析).
- 強度聲明:`verifySql` 為「與 IR 結構一致」之檢查,**不是對 IR 本身(`lowerFind`)語意之驗證**;`lowerFind` 若把 `or` 誤降為 `and`,期望序列與實際序列同樣錯而放行——語意由案例表閘門、`api-matrix`(獨立手寫 SQL 預言機)、wsemi 之 `lowerFind` 契約測試(`_lowerFindCases` 節點語意期望表)守住.
- **綁定值之型別**: `emitKnex.mjs` 之 `isScalar` 只接受字串、布林、非 `NaN` 之數值與有效之 `Date`(wsemi `isDate`,以內部槽判定,含他領域者,不執行呼叫端函數;2027-01-02 起,原為自寫),其餘拋錯.測試:`unit-sqlbuild`〈isScalar〉.
- **檢查之值即使用之值**:`verifySql` 通過後,`buildSql.out()` 以 `snapshotValues` 把綁定值轉為獨立快照(Date 以時間值重建新實體;其餘純量本即不可變)——knex 的 bindings 與 IR 持有同一個 Date 實體,若不複製,驗證與送出之間(`await client.connect()` 空檔)該實體被改動(如存取器汙染於建句時取得它再改寫)則送出之值不是驗證之值(外審 opus F2,已修;`unit-sqlbuild`〈snapshot〉案與變異 M41 守住).表名拆段以 `splitDots` 手動為之,不用 `String.prototype.split`(外審 opus F3;變異 M42).**建句途中亦然**(外審 sol F03,上列快照只管「驗證之後」):`emitKnex` 交給 knex 的 Date 一律是依時間值重建的獨立副本(`toKnex`),knex 讀值屬性(如 `isRawInstance`)時若被就地改寫,被改的只是副本,IR 持有的 Date 不受影響,`verifySql` 以時間值(`timeOf`,經 `Date.prototype.getTime.call`,不查屬性)比對 IR 與 bindings 而拒收;原做法讓 IR 與 knex 共用同一 Date,途中改寫會同時改兩邊而通過驗證(公開 `delAll` 刪錯列);單元測試 `should reject, never send, a Date that is rewritten in place while knex reads its properties` 與變異 M47 守住.
- 無任何關閉驗證之開關(無環境變數、無選項;`unit-sqlbuild` 讀檔斷言).
- 汙染掃描:`test/tools/pollutionSweep.mjs`(單元測試用 24 名 × 5 值;全量 `node test/tools/pollutionSweep.mjs --all [--protos] [--list-threw]`:母體 = `node_modules/knex/lib` 內出現過之屬性名,不證明無未知名稱,證明力來自 `verifySql` 全文比對).**升版 knex 時必重跑全量掃描**(且 knex 輸出格式改變時 `verifySql` 序列不等 → fail-closed,由測試揭露).
- 測試:`unit-sqlbuild`(節點語意 SQL、表名佔位、order、發射端縱深、verifySql 正反例含 18 種語意竄改與 25 種通用竄改、汙染掃描、non-configurable 子行程、行程自然結束)、`api-find`(汙染 select/delAll 為 same 或 statement check)、`api-write-safety`.

## R21 `createTable` 之欄位型別推定(pg1205;S49)

- 規則:`getValueType` 之固定常數集合依樣本值之 JS 型別推定(README〈`createTable` column types〉為對外之表):`isstr`:形如 `YYYY-MM-DDTHH:mm:ss[.fff][Z]` 且 wsemi `istime` 判定為實際存在之時刻(年 `0000` 另排除)→ `TIMESTAMPTZ`,其餘 `TEXT`(含 `+08:00`、僅日期、數字字串);`isnbr`:非整數 → `DOUBLE PRECISION`,int32 內整數 `INTEGER`,int64 `(-2^63, 2^63)` 內 `BIGINT`(下界為開區間:數值 `-2^63` 之十進位文字 `-9223372036854776000` 逾 int64 下界而被 PostgreSQL 拒收,外審#9;int64 兩端附近 10001 個 double 僅此一值逾界),其餘(逾 int64、`-2^63`、±Infinity、NaN)`DOUBLE PRECISION`;`isbol` → `BOOLEAN`;`null` → `TEXT`;真 Date(以內部槽判定,不呼叫其方法)→ `TIMESTAMPTZ`,無效 Date → `null` 由 `genSqlForCreateTable` 以 `invalid createTable: invalid date value at [<i>]` 拒絕(送出任何語句之前);其餘 `JSONB`.
- BIGINT 經驅動讀回為字串(README 已載).
- 測試:`unit-createtable-types`(Y1 數值〔含 BIGINT 不變式:凡推為 BIGINT 者其十進位文字落在 int64 內〕、Y2 Date、Y3 ISO 字串、Y4 其餘型別、Y6 樣本鍵於兩次讀取之間改變不得送出零欄表);`api-returnlist-pk` T1(各型別建表、寫入、讀回之真資料庫對照).
- 盤點:`rg -n "getValueType|reIsoTime" src/WOrmPostgresql.mjs`(定義 1 處、使用 1 處).
