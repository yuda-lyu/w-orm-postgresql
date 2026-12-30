# 規則帳本:已知限制(文件化)

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## 已知限制(文件化)

- **order 的 Proxy 陷阱訊息回顯(外審 sol F04;既有,HEAD 同,刻意保留)**:`readOwn` 在 `Reflect.ownKeys`/`getOwnPropertyDescriptor` 拋錯時把呼叫端 hook 的 `err.message`(經 `clean` 限 200 字、去控制字元)放進 `invalid find|order: can not read keys: … at […]`。依本帳本「其餘例外一律包成新 Error(保留其訊息)」規則,訊息只回到寫了該 hook 的呼叫端,不跨越任何信任邊界(JSON 造得出的物件不會有 Proxy 陷阱);若日後要求固定原因字串,屬主控裁示之破壞性微調,本輪不改。
- **`insert(…, {returnList:true})` 對各型別主鍵之寫法**:原限制(BIGINT/NUMERIC 字串輸入須與回傳字串同形)已於 pg1205(2026-12-15)以資料庫判定解除,見 R20;矩陣(主鍵欄型別 × 輸入寫法 598 格)修後 0 格不符.

- **第 76 項殘餘(R13)**:①視圖輸出欄若取名 `ctid`/`tableoid`/`xmin`/`xmax`/`cmin`/`cmax`,find/order/`opt.pk` 一律拒收(收窄);②63 bytes 以 UTF-8 計,**非 UTF8 伺服器編碼**下長多位元組欄名可被伺服器截斷而解析到他欄(HEAD 同,非回歸;README 限 UTF8);③支援 PG ≥ 12(`oid` 在 PG ≤ 11 且表帶 OIDS 時為系統欄;實測僅 PG 17);④insert/insertBulk/save(autoInsert:true) 不預先拒收系統欄名(由 PG 回報;寫入路徑無「條件變寬」之危險);⑤`delAll` 遇函數名欄名以 DB 錯誤物件(42703)reject、遇系統欄名以 `Error`(`invalid find`)reject;⑥`{c:{$in:[]}}` 不引用欄位,錯欄名在此形狀不被回報(R7 裁示).
- **汙染保證之範圍(R12;外審 opus F2/F3/F4)**:保證涵蓋**資料型汙染**(JSON 造得出之屬性);存取器、函式值、`Symbol` 鍵之汙染需程式碼執行權,不在保證內,惟縱深:表名拆段不用 `String.prototype.split`(`splitDots`;`Symbol.split` 函式可改寫其結果,`pollutionSweep --symbols` 驗證)、驗證通過後之綁定值轉為獨立快照(`snapshotValues`:knex 的 bindings 與 IR 共用 Date 實體,存取器於建句時取得該實體並在連線等待期間改寫即可令送出之值不同於驗證之值,已修並有單元測試)。**連線參數**由 `pg` 自一般物件讀取(`options/host/ssl` 可繼承被汙染之 `Object.prototype`,例如 `options: '-c search_path=other'` 令未限定 schema 之表解析到他 schema):HEAD 同,非回歸,不在本套件控制範圍(`pgq` 只保護 query config)。
- **主鍵三函數(selectByPk/save/del)之建句在連線之後**(逐筆;汙染下建句失敗時 `del` 為整批 reject 而非逐筆 `ok:0`,訊息為 `invalid find: … (statement check)`);select/delAll 則建句先於連線(S11)。
- **knex 版本(主控 2026-10-20 裁示:鎖確切版本)**:`package.json` 之 `knex` 為確切版本 `"3.3.0"`(不帶 `^`;比照 w-maplibregl-vue 鎖 `maplibre-gl`),理由:`verifySql` 之期望序列依 knex 現行輸出格式(括號/運算子/`and` `or` 連接詞),使用端安裝時若取得 3.x 新 minor 而格式改變,所有 select/delAll 會 fail-closed 拒絕。**升版 knex 須**:①改 `package.json` 確切版本並更新 lock;②跑 `unit-sqlbuild` 與 `node test/tools/pollutionSweep.mjs --all --protos --symbols`;③IR/SQL 形狀若有變,更新 `test/tools/irSemantics.mjs` 之 `SQL` 骨架(IR 契約表與快照屬 wsemi,第 94 項①起不在本套件重產);④重跑案例表閘門。`dist/` 由發布流程重建(追蹤中之舊 `dist/` 仍 `require('mongo-sql')`,發布前須重建,本輪以 `tmp/build-dist-run02.mjs` 驗證 UMD 打包與載入可行)。
- **verifySql 與汙染(R12)**:`verifySql` 為與 IR 同源之結構檢查,不是語意證明;`Object.prototype` 等內建原型被資料型汙染了 knex 內部會讀取之名稱時(`join set wrapIdentifier isRawInstance returning using where with only order having offset limit lock waitMode distinct union hintComments distinctOn _tableName` 等,依值而定),`select`/`delAll` 以 `invalid find|order: … (statement check)` fail-closed reject(拒絕服務而非靜默改寫;本套件不改動全域原型);non-configurable 汙染無法被任何程式移除,同樣由 `verifySql` 兜底;汙染掃描之母體為 knex lib 內出現過之名稱(不證明無未知名稱,證明力來自全文序列比對);knex 升版須重跑全量掃描.
- **布林不對稱(R11 裁示維持)**:布林值於 `=`/`$ne`/比較運算子為字面值(`IS TRUE`…),於 `$in`/`$nin` 內為綁定參數(HEAD 即如此):`{s:{$in:[true]}}` 對文字欄可命中 `'true'`,`{s:true}` 為型別錯.IR 移 wsemi 前以此定案.
- **主鍵值 `$..$`(R4 放寬)**:對非 text 主鍵欄為與其他型別不符字串相同之 PG 型別錯(`selectByPk` 回 null、`del` 逐筆 `ok:0`、insert/insertBulk/save 以 PG 錯誤 reject);`save` 逐筆執行、不包交易(既有),故前筆已寫入而後筆型別錯時整批 reject 但前筆已存在.
- **寫入路徑 `save(autoInsert:true)` 於可更新視圖不支援**(`RETURNING (xmax = 0)` 在視圖 42703;HEAD 同).

- 檢核器不查 schema:欄名不存在、大小寫變體(所有路徑皆以雙引號引用欄名,不折疊;含大寫之鍵須與欄名逐字相同)由 PG 回報.`{c:{$in:[]}}` 不引用欄位,錯欄不被回報.
- **第 76 項已解決(R13)**:欄名未限定引用 + 表別名 `"$t"` + 拒收 6 個系統欄名後,錯拼欄名為函數名或與表名同名者由 PG 回報 42703,條件不再對全表成立(舊版 HEAD:`{concat:{$ne:'x'}}`、`{tableoid:{$gt:0}}` 使 `delAll` 刪光全表).殘餘限制見下列「第 76 項殘餘」各條.
- 欄名限識別字(Unicode 字母可);含 `$`、`.`、引號、空白、連字號者不支援(需以 view 或欄別名重新命名).
- 整數超過 2^53 之精度由呼叫端自負(用字串或 bigint);Buffer 值適用 bytea 欄(`api-write-safety` 已測 insert 與 UPDATE).
- 表名(`opt.cl`)為建構設定,視為可信、不檢核:含 `"` 者 `quoteTable` 原樣使用(呼叫端自負之 SQL 片段,不經 `verifySql` 詞彙驗證);主鍵名(`opt.pk`)則於建構時檢核為識別字(R9);`createTable` 之表名為呼叫端參數,經 `cvTable` 檢核(R9).
- 單一 find 之上限:深度 32、`$and/$or` 長度 1000、`$in/$nin` 長度 10000、節點 100000(以上為 wsemi 預設,pg 不下調)、欄名 128 字元(wsemi;pg 另限 63 bytes)、綁定參數 65535(pg 專屬,第二階段).
- **Date 值的序列化屬 `pg` 套件(HEAD 同,外審 opus 三.2/三.3,未處理)**:`pg` 以 `getTimezoneOffset()`(整數分鐘)配當地時間序列化 `Date`,程序時區之歷史偏移含秒(LMT)時送出之時刻偏差數秒至數十秒(實測 `TZ=Africa/Monrovia` 1930-06-01 → −30000 ms;`Asia/Taipei` 無偏差),寫入與 find 同受影響;超出 PG timestamp 範圍之有效 Date 於連線後由伺服器報錯(非 `invalid find`),對 TEXT 欄則以序列化字串比較不報錯.dspec 將 DATE 範圍歸各後端轉譯層,是否於第二階段預檢/改送 UTC ISO 字串待主控裁示.
- `cvOrder` 的欄名鍵自第 58 項起與 find 同文法(僅識別字;JSON 取值鍵與 `::` 轉型鍵 reject,C5/C5A,主控 R3 裁示).
- `cvKey` 仍保留 bigint、Buffer 之快取鍵分支:find 路徑已不可能含此二型別(reject),分支只在 `cvKey` 被直接以含此二型別之物件呼叫時有意義(方案 §4.5「`cvKey` 不動」).
- 頂層 `new Proxy({}, {})` 與回報零鍵之 Proxy(如 Vue 3 `reactive({})`)由「全部」改為 reject(wsemi `cvOrmFind` 規則 16:空即全部須可證明為真實空物件);須傳 `{}`/`undefined`;非空 Proxy 包一般物件照常接受.無可用 `structuredClone` 之環境(Node 17 以下)此項檢核降級(wsemi 已知限制 9).
- (已取消)舊限制「首尾皆 `$` 之字串於 `$gt…$lte` 不支援」隨 mongo-sql 移除:現為字面值.
- 頂層 find 非 `undefined`/一般物件者 reject(裁示 B),見〈條件(find)之支援範圍〉;不再有「維持現況」之項目.
- pg 連線層本身(`pg` 套件內部讀取一般物件之處,如 `Client` 建構設定、型別解析器)不在本套件控制範圍;送出之查詢設定物件已改 null 原型(R8).
- 呼叫端傳入之 `data` 的 `cloneDeep` 若拋例外(getter 拋錯等):已移入 try,reject 前發 1 次 `error` 事件(insert、insertBulk、save、del;外審 opus F13/Argon F7).
- `Object.prototype.get`/`.set` 被資料型汙染:`pg` 套件內部 `defineProperty` 之描述子字面量繼承之而拋 `Getter must be a function`,**所有**函數 reject(fail-closed 之拒絕服務,屬 `pg` 套件;op1534 起 `new PgClient(...)` 移入各函數之 try,與連線失敗同樣發 1 次 `error` 事件).本套件自身之描述子已改 null 原型.
- **結果不明(op1534;固有限制)**:寫入之語句已送出而連線中斷、或逾客端之上限(`query timeout`、`commit timeout`)時,伺服器可能已執行,從客戶端無從得知;`57014` 者不在此列(確定未生效).各函數之資料狀態與可否重送見 README〈Timeouts, retries and concurrent calls〉.連帶:`useCache` 下,結果不明之寫入若於其後才由伺服器完成,期間讀入快取之舊列會留到該實例下次寫入.
- **useCache 之範圍**:快取只由同一實例之寫入清除;他實例、他行程、他程式之寫入不會被察覺(README 已載).
- **不修(主控 run02 複審裁示)**:`selectByPk(true)`/`selectByPk(1e12)` 於 INTEGER 主鍵表由 PG 回 `42804`/`22003` 而 reject(`isErrPkType` 只涵蓋 `22P02`/`22007`)——型別與欄位不符之主鍵值依欄位型別而異,維持 reject(僅訊息為 PG 原文),與 HEAD 相同.

- 第 66 項(R17)已知限制見 R17〈已知限制〉9 條;另:單一無可列舉鍵之記錄(`insert({})`、`save({})`、`del({})`、單元素陣列含 null/undefined/空字串/NaN;`[{}]` 不在此列,見 R27)被入口守衛視為空輸入、不進主鍵檢核(R10 既有,外審 minimax #2 指出,維持不修);`selectByPk` 遇 42804 型別錯 reject(既有,外審 minimax #5,維持不修);`order` 欄名含孤立代理時訊息原樣回顯(`cvFind.clean` 置換控制字元與不可見字元〔C0、DEL、C1、行分隔、方向與零寬字元,同 wsemi 對 `find` 之範圍;op1534 前只有 C0 與 DEL〕,不含孤立代理;外審 minimax #9,未動).
