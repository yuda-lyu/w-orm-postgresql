# 規則帳本:連線、關閉、逾時與儲存位置

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## R23 關閉連線失敗不影響操作之結果:八個函數皆以操作本身之結果或錯誤落定(pg1205b,2026-12-15,使用者裁示 2;op1534,2026-12-24 擴及讀取類與操作已失敗者;S52–S54)

- 規則:
  - S52 八個公開函數(`createTable`、`select`、`selectByPk`、`insert`、`insertBulk`、`save`、`del`、`delAll`)之 `finally` 關閉連線一律經 `pgClose(client, mode)`.`pgClose` **永不拋錯**:`pgEnd` 之失敗(含逾 5 秒,R24)不 reject、不發 `error` 事件,改走既有診斷出口 `diag('client end failed', { mode, ...diag.brief(err) }, () => err)`(R18 站點 22;預設只輸出標籤與摘要,`logDetail` 為遮罩後細節,`funLog` 取代 console).理由:操作之結果於關閉之前已確定(寫入已提交,或列已收到,或已知失敗原因),以關閉之錯誤取代之,會使呼叫端把已寫入者當成未寫入、丟掉已收到之列,或看不到真正之失敗原因.
  - S53 操作已失敗而關閉亦失敗者,reject 操作自身之錯誤、`error` 事件恰一次,關閉失敗另為一則診斷(原:關閉之錯誤取代原錯誤且不發事件).連線已由本套件中斷(`killed`:操作中逾時,或連線階段失敗)者不再關閉、無此診斷(R24 S57、S64).
  - S54 `pgClose` 為關閉連線之單一出口:`pgEnd(` 共 2 處(定義 1、`pgClose` 內 1);`pgClose(` 共 9 處(定義 1 + 8 個公開函數各 1);診斷出口為 `diag(` 第 4 站,其 label 固定、safe 只含 `mode` 與 `diag.brief`.
- **站點全集**(盤點:`rg -n "pgEnd\(|pgClose\(" src/WOrmPostgresql.mjs`;判準:下表 8 個公開函數之關閉處恰各 1,皆為 `finally` 內之 `await pgClose(client, '<函數名>')`,其餘為定義與 `pgClose` 內之呼叫;`client` 為 `null`〔建構驅動失敗,或 `save`、`del` 全數於連線前拒絕〕者不關閉):

  | 函數 | 關閉處 | 操作成功之判定點(其後關閉失敗不影響) | 關閉失敗時 | 測試 |
  |---|---|---|---|---|
  | `createTable` | `:1008` | `CREATE TABLE` 語句成功(單一非交易語句) | resolve `{ ok: 1 }`;DDL 失敗者 reject 該錯誤物件;診斷 1 則 | `unit-end-after-write` E1/E2;`api-returnlist-pk` M6 |
  | `insert`(含 `returnList`、含混合批重做) | `:1462` | `COMMIT` 成功 | resolve 原結果(兩種形狀)、發 `change`;失敗者 reject 自身之錯誤 | E1(含 `returnList`、重做變體)/E2(COMMIT 失敗);M6 |
  | `insertBulk` | `:1597` | `COMMIT` 成功 | resolve `{ n, nInserted, ok }`、發 `change`;失敗者同上 | E1/E2;M6 |
  | `save` | `:2038` | 各筆語句皆定案(逐筆結果已定)且整批未失敗;各筆自身失敗保留為該筆 `ok: 0` 與 `err` | resolve 逐筆結果、發 `change`;整批失敗者 reject 自身之錯誤 | E1(含 `autoInsert:false` 變體)/E2;M6 |
  | `del` | `:2226` | 同 `save` | resolve 逐筆結果、發 `change`;整批失敗(連線後建句失敗,只在 `Object.prototype` 被資料型汙染時可達)者 reject 自身之錯誤 | E1/E2;M6 |
  | `delAll` | `:2381` | `DELETE` 語句成功(單一非交易語句) | resolve `{ n, nDeleted, ok }`、發 `change`;失敗者 reject 該錯誤物件 | E1/E2;M6 |
  | `select` | `:1153` | 列已收到 | resolve 各列(`useCache` 者照常進快取);查詢失敗者 reject 自身之錯誤 | E2/E3;`unit-diagerr` F4;M6 |
  | `selectByPk` | `:1291` | 列已收到 | 同 `select` | E2/E3;`unit-diagerr` F4 |

- 已知限制:COMMIT 之確認訊息於傳輸中遺失(伺服端已提交、客戶端未收到回覆)時,`COMMIT` 那一句 reject,是否已提交從客戶端無從得知,為固有限制(見〈已知限制〉之「結果不明」;README 〈Timeouts, retries and concurrent calls〉逐函數列出可否重送).
- 測試與指令:`npx mocha --no-parallel test/unit-end-after-write.test.mjs test/unit-diagerr.test.mjs test/unit-diaglog.test.mjs --timeout 180000`(假驅動,不需 docker;E1 六個寫入函數 + 變體各自於關閉失敗時 resolve 原結果、恰 1 則診斷〔標籤、摘要只含 mode/errType/errCode、不含憑證與錯誤原文〕、`change` 一次、`error` 事件 0 次;`save`/`del` 逐筆失敗(`ok: 0`)而關閉失敗者仍 resolve、診斷 1 則;`useCache` 下寫入後即使關閉失敗快取仍清除;`save`/`del` 全數於連線前拒絕者不連線、無關閉亦無診斷;E2 操作失敗〔八函數之連線後第一個失敗語句、`COMMIT` 失敗、`del` 於汙染下連線後建句失敗〕而關閉亦失敗者 reject 自身之錯誤、`error` 事件恰一次、關閉失敗為 1 則診斷;E3 讀取類 resolve 已收到之列、診斷 1 則;E4 `funLog` 拋錯不改變 resolve 結果;E5 以 `end()` 延後完成之驅動斷言 resolve 與 reject 皆於關閉完成之後才 settle、關閉失敗之診斷已送出;E6、E7 見 R25 S62);`npx mocha --no-parallel test/api-returnlist-pk.test.mjs --timeout 900000`(需 docker)之 M6(真 PostgreSQL,以子類別於真關閉連線後拋錯,資料已提交、結果不變、診斷 1 則).
- 變異(逐站點):pg1205b 者見 R20 末〈變異結果〉;op1534 者見 R24 末.

## R24 逾時:資料庫或網路不回應時,每次呼叫仍於期限內落定;連線失敗亦須中斷(op1534,2026-12-24;S55–S60、S64)

- 規則:
  - S55 驅動之三種呼叫(`connect`、`query`、`end`)一律經 `pgWait(client, fun, ms, what)` 等待(wsemi `pmTimeout`),上限依序為 `connectTimeoutMs`(預設 30000)、`queryWaitMs`(= `queryTimeoutMs` + 5000,上限 2147483647)、`closeWaitMs`(固定 5000).不得有未經 `pgWait` 之驅動等待.
  - S56 每一句語句之上限先由**伺服器**執行:`pgClient` 以連線參數 `statement_timeout` 送出 `queryTimeoutMs`(預設 300000).到時伺服器取消該句並回 `57014`,連線照常可用,該句**確定未生效**.
  - S57 客端之上限到時,拋固定詞彙 `<connection|query|commit|close> timeout`(`code` 為 `'TIMEOUT'`,本套件自身之錯誤,不經 `diag.err`),並以 `pgKill` 銷毀 socket.其後同一連線之語句(交易之 `ROLLBACK`、`save` 之下一筆、`del` 之其餘各筆)於 `pgRun` 開頭立即拋同一錯誤,不送出、不再各等一次;`pgClose` 不再關閉;`client.on('error')` 不輸出診斷.`COMMIT` 之訊息獨立(`commit timeout`):只有它表示整批是否寫入不明.
  - S58 是否為本套件之逾時,以 `pmTimeout` 之觀察事件(`onTrace` 之 `type === 'timeout'`)判定,不比對 `err.code`:驅動或使用端程式拋出之值也可能帶 `TIMEOUT`,那是一般之驅動失敗,連線照常使用與關閉.
  - S59 `opt.connectTimeoutMs`、`opt.queryTimeoutMs` 之有效值為 1 至 2147483647(Node 計時器與 `statement_timeout` 之共同上限)之整數或其數字字串;其餘(`0`、`null`、`Infinity`、小數、負數等)一律視為未給而用預設,**不表示無上限**(PostgreSQL 之 `statement_timeout=0` 為無上限,故 `0` 不可原樣送出);讀取即拋錯者建構 throw(R19 S35).
  - S60 驅動以非物件 resolve 語句者(驅動以真假值分辨成敗:綁定值之 `toPostgres` 拋出 `undefined`、`null`、`''` 時被當成成功,而該句並未送出),`pgRun` 拋 `query returned no result`.
  - S64 連線階段以**任何**原因失敗(逾時、認證失敗、認證機制或 TLS 不受支援、伺服器回錯誤)者,`pgConnect` 先以 `pgKill` 銷毀 socket 再拋出原錯誤:錯誤為同一物件,訊息與 `code` 不變;不依錯誤之種類或 `code` 決定是否中斷.公開函數於連線失敗而落定時,該 socket 必已銷毀.
- **為何要兩層**:①只有伺服器端時,網路中斷或伺服器停擺則取消之回覆到不了,呼叫仍永不落定;②只有客端時,客端放棄等待而伺服器仍在執行,每次逾時之寫入皆結果不明,且佔住之鎖不放.故伺服器端先到,客端多 5 秒寬限為後備;寬限不可為 0,否則兩者同時到期而由客端先中斷,把可確定未生效者變成不明.
- **為何銷毀 socket**:驅動之 `end()` 送出結束訊息後等對方關閉,對方不回應即不落定,且佔住之 socket 使行程不結束.銷毀後伺服器端未提交之交易由伺服器回滾.連線階段失敗者亦同:驅動於此階段只回報錯誤而不關閉 socket(伺服器表示不支援 TLS 時只關閉寫入端),伺服器不關線者即留著,佔住伺服器之連線名額並使行程不結束.
- 站點全集(盤點:`rg -n "pgWait\(|pgKill\(|killed\.|statement_timeout|pmTimeout\(" src/WOrmPostgresql.mjs`):

  | 站點 | 判準 |
  |---|---|
  | `pgWait(` 4 處 | 定義 1(`:649`)、`pgConnect`(`:673`)、`pgRun`(`:688`)、`pgEnd`(`:695`)各 1 |
  | `pmTimeout(` 1 處 | 於 `pgWait`(`:652`),帶 `onTrace` |
  | `pgKill(` 3 處 | 定義 1(`:639`)、`pgWait` 之逾時分支 1(`:664`)、`pgConnect` 之 `catch` 1(`:676`,不分原因) |
  | `killed.` 5 處 | `set` 於 `pgKill`(`:640`)、`has` 於 `pgClient` 之監聽(`:628`)、`pgRun`(`:685`)、`pgClose`(`:702`)、`get` 於 `pgRun`(`:686`) |
  | `statement_timeout` 程式碼 1 處 | 於 `new PgClient({ connectionString, statement_timeout: queryTimeoutMs })`(`:622`) |

- 測試與指令:
  - `npx mocha --no-parallel test/unit-timeout.test.mjs --timeout 180000`(不需 docker;真驅動對本機假伺服器 `test/tools/fakePgServer.mjs`,只在指定之訊息不回應):T1 連線無回應(8 函數)、T2 各語句無回應(交易之 BEGIN/INSERT/COMMIT、混合批重做、`save` 預讀與寫入〔最後一筆與非最後一筆〕、`del`、單一語句)、逾時後不再使用連線(8 函數,假驅動之呼叫紀錄內無 `ROLLBACK`、無 `end()`)、T3 關閉無回應(8 函數,診斷訊息為 `close ***`:原文 `close timeout`,該檔之密碼刻意為 `timeout` 而經遮罩)、T4 逾時後無 `client error` 診斷、無未處理之拒絕、行程自行結束(獨立子行程 `test/tools/timeoutScenario.mjs`)、T5 伺服器於寬限內取消者得 `57014` 且連線不中斷、T6 外來之 `TIMEOUT` 為一般失敗、T7 選項、連線字串自帶者於伺服器端優先;連線字串之值較長者,客端仍於 `queryTimeoutMs` 加 5 秒放棄;另有正常回應者之語句序列與結束訊息不變之對照;T9 連線階段失敗而伺服器不關線(認證失敗、未給密碼、伺服器簽章不符、機制不受支援、伺服器不支援 TLS 共 5 種 × 8 函數:錯誤不變、落定當下 socket 已銷毀;各 20 次連續呼叫,伺服器同時開著之連線不超過 1 條;獨立子行程 `test/tools/connFailScenario.mjs` 可自行結束).
  - `npx mocha --no-parallel test/api-write-safety.test.mjs --timeout 900000`(需 docker):真 PostgreSQL 之鎖等待使寫入逾 `queryTimeoutMs` → `57014`、資料於釋放鎖之後仍為原值;角色層設定、選項、連線字串三者之優先序.
- 變異(op1534):以主控之機械變異工具對本輪全部改動行逐項變異,另以指定錨點補世代比較刪去、`clearCache()` 移到事件之後、`pgRun` 開頭檢查刪去、`late` 恆真與恆假、`pgKill` 不銷毀、`COMMIT` 判斷刪去、`isobj` 檢查刪去、寬限改 0、`emitChange` 不複製;結果見 state.md〈最近一次驗證〉.
- 已知限制:①上限以句計,無整個呼叫之總上限:`save`、`del` 之總時間可達各句之和;②連線字串自帶 `statement_timeout` 者只取代伺服器端之上限(驅動之行為),客端仍於 `queryTimeoutMs` 加 5 秒放棄;兩者不同時,寫入可能得到結果不明之 `TIMEOUT`.README 已載明上限一律改用 `opt.queryTimeoutMs`,並自連線字串移除;③`save`、`del` 逐筆之 `err` 只有文字,無 `code`;④經連線池代理(PgBouncer)者須令其略過啟動參數 `statement_timeout`,否則拒絕連線;略過後伺服器端無此上限,須另以 `ALTER ROLE` 或 `ALTER DATABASE` 設同一值,否則每次逾時皆為結果不明之 `TIMEOUT`(依其文件,未以真代理實測);⑤期限只涵蓋等待,不涵蓋驅動自身之同步運算:驅動解析內容截短之訊息時可能陷入同步迴圈,或拋出未捕捉之例外,`pmTimeout` 與 `client.on('error')` 皆無從處理.正常之 PostgreSQL 不會送出此種訊息.

## R29 決定儲存位置之設定給了而無效者,建構時拒絕,不改用預設;名稱依字面使用(2026-12-27;S81–S88;統一規格 T14)

- 狀態:已套(2026-12-27,ob1681、修正輪 ob1681b 與收尾輪 pg3,第 1681 項;晚於 1.0.111).
- 成因:`opt.url`、`opt.db`、`opt.cl` 給了而不是有內容之字串(數字、`URL` 物件、設成空字串之環境變數),或 `opt` 本身不是物件時,原忽略而用預設,資料寫進預設之資料庫與資料表而沒有任何提示.
- S81 `opt.url`、`opt.db`、`opt.cl` 為 `undefined`、`null` 者為未給,取預設;給了而不是有內容之字串者(含空字串、數字、包裝物件、物件、陣列、函數)建構時同步拋 `invalid opt.<鍵>: must be a non-empty string`.只有空白之字串為有內容:`opt.db`、`opt.cl` 照收,`opt.url` 依 S87 拒絕.
- S82 `opt` 為 `undefined`、`null` 者取全部預設;給了而不是物件者拋 `invalid opt: must be an object`.類別實例、無原型物件、模組命名空間、自訂標籤之物件與 `Proxy` 照收,繼承之鍵照讀;陣列、函數、`Map`、`Date`、包裝物件等內建型別不收.
- S83 先於建立 `pg.Client` 與任何連線;訊息為固定詞彙,不回顯輸入值.每鍵只讀一次,檢核之值即使用之值.不可讀者(R19)、含 NUL 或孤立代理者(R17,二者皆有時報 NUL)之訊息不變;三鍵依 url、db、cl 之序檢核,先於 `pk`.
- S84 以點結尾之規則(T14〈不同之名稱不得落到同一處〉)不套:三鍵為連線字串、資料庫名與資料表名,不組成檔案路徑.其他鍵(`pk`、`useCache`、逾時二項、`logDetail`、`funLog`)之處置不變.
- S85 `opt.db` 一律依字面使用:所連之資料庫名稱與所給者逐字相同,主機、埠、使用者、密碼與其餘連線參數不因名稱而異.`opt.db` 只為名稱,連線參數寫於 `opt.url`.
  - 連線設定只由 `src/genPgConn.mjs` 組出,src 與測試(`test/tools/pgContainer.mjs` 之 `newPgClient`)不得另行組連線字串.`opt.url` 之各項由驅動解析,資料庫名稱置於主機之後、參數之前;只含英數、底線、連字號之名稱照寫,其餘名稱以固定之 `x` 佔位.兩者皆於連線之前把 Client 之資料庫名稱設為所給者(`setDb`),故不受參數內之 `database`、`db`、`dbname` 影響.
  - 不以百分比編碼後逕接代之:驅動解碼路徑時不還原 `; / ? : @ & = + $ , #` 之編碼,`.` 與 `..` 另被當成路徑段落,得不到逐字相同.
- S86 名稱之長度上限:`opt.db`,與 `opt.cl` 所含之每一段名稱,逾 63 位元組(UTF-8,`isLongName`)者建構時拋 `invalid opt.<鍵>: must not be longer than 63 bytes`,先於任何連線——PostgreSQL 截短逾長之名稱而不報錯,前 63 位元組相同之兩個名稱為同一處.恰 63 位元組者照收.分段同 `quoteTable`(`buildSql.mjs` 之 `tableNames`):未含雙引號者以 `.` 分段;含雙引號者取各雙引號識別字之名稱(成對之雙引號為一個字元,其內之 `.` 不分段)與其外之各段.
- S87 `opt.url` 之形式、參數與路徑(`src/genPgConn.mjs` 之 `chkUrl`、`genPgConn`;主控裁定):
  - 驅動認不出主機之寫法——未以 `scheme:` 開頭者(`h:5432`、`h`、`帳號:密碼@h:5432`、`h?host=…`),與其前有空白者——建構時拋 `invalid opt.url: must start with a scheme such as postgresql://`,先於 `opt.db` 之檢核:驅動會改連預設之主機(`localhost` 等).開頭與結尾之換行、定位字元驅動不計,照收;只有 `?` 參數者照收.
  - 主機、埠之後可接 `?` 與連線參數,照所給之文字交給驅動.
  - 主機之後另有路徑者(`/foo`、`/foo/`、`//`、`/.` 等,含與 `opt.db` 相同者,含 `postgresql:/foo`)建構時拋 `invalid opt.url: must not contain a database name, use opt.db`,先於 `opt.db` 之檢核;只有一個 `/` 者視同沒有.密碼含未編碼之 `/` 者同此.
  - `#` 與其後之文字由驅動捨棄,照收.密碼含未編碼之 `#`、`?` 者驅動認不出所指之主機(改前即然),須百分比編碼.
  - Unix socket 之寫法(`/資料夾`、`/資料夾 名稱`、`socket:/資料夾?db=…`)原樣交給驅動,資料庫為 `opt.db`;`postgresql://%2F資料夾`、`?host=/資料夾` 同一般寫法.
  - 只以一個正則分出[前段][路徑][其後]三段,界線同驅動所用之 WHATWG URL;各段之內容(帳密、主機、參數)不自行解析.`pg-connection-string` 未列於 `package.json`,`pg` 內部之 `connection-parameters` 不屬公開介面且會讀憑證檔,故不於建構時取用.
- S88 `createTable` 之表名(`src/cvWrite.mjs` 之 `cvTable`):任一段名稱逾 63 位元組者,不論是否以雙引號書寫,以 `invalid createTable: invalid table name` 拒絕,不連線;分段與計法同 S86(`tableNames`、`isLongName`).收表名之公開入口只有 `opt.cl`(S86)與 `createTable(cl)`(本條);其餘函數只用 `opt.cl`.
- 單一擁有者:`src/chkStoreOpt.mjs` 之 `chkOpt`、`getLoc`,與測試案例表 `test/tools/storeOptCases.mjs` 於 w-orm 系列各套件逐位元組相同(統一規格 T15),改其一須各套件同步.`opt` 是否為物件依 T15.5:內建型別之物件不收而不看標籤.本套件經建構內之 `getName` 使用:先以 `chkOrmStr` 檢核良構,再交 `getLoc`,其第 4 引數為該設定自己之檢核(url 為 S87 之形式與路徑,`chkUrl`,db、cl 為 S86 之長度),以點結尾之檢核不作用.
- 盤點:①`rg -n "chkOpt\(|getLoc\(" src/WOrmPostgresql.mjs`(`chkOpt(` 1 處,先於各鍵之讀取;`getLoc(` 1 處,在 `getName` 內);②`rg -n "getName\(" src/WOrmPostgresql.mjs`(url、db、cl 共 3);③共用檔與他套件以統一規格 T15.1 之比對指令核對;④`rg -n "new (pg\.|Pg)Client\(|connectionString" src test --glob "*.mjs"`:以 `url` 與 `db` 組連線字串者只有 `src/genPgConn.mjs` 一處;⑤`rg -n "isLongName|tableNames" src`:定義於 `buildSql.mjs`,使用者為 `buildSql.mjs`(欄名)、`WOrmPostgresql.mjs`(db、cl、資料鍵)與 `cvWrite.mjs`(`cvTable`).
- 測試:`unit-storeopt`(118 案:三鍵 × 無效值 15 種、`opt` 35 種、未給、照收之 `opt` 形式、名稱 24 種、每鍵讀取次數、多鍵次序;每一拒絕案同時斷言沒有建立驅動之 Client、沒有連線),修前紅 80 案,其餘 38 案為前後皆綠之對照;站點計數於 `unit-readable-probe`.S85–S88 於 `unit-dbname`(478 案:名稱 45 種 × 密碼 3 種以真驅動連到本機假伺服器,核對伺服器所收之啟動參數;名稱 45 種 × 位址 4 種核對驅動之連線設定;帳密 5 種 × 埠之後之寫法 9 種 × 名稱 10 種核對伺服器所收之資料庫與 `application_name`;路徑 15 種 × 前段 9 種 × `opt.db` 4 種之拒絕;socket 13 種;沒有主機與前後換行者 12 種;驅動認不出主機者 21 種 × `opt.db` 5 種之拒絕;長度之邊界;`PGSSLMODE` 與 `sslmode` 使驅動先要求 TLS),另於 `api-wellformed`〈opt.db is used literally …〉以真 PostgreSQL 建立 10 個特殊名稱之資料庫並讀寫,其中 2 個另以帶參數、`/` 加參數、`/` 之 `opt.url` 核對 `current_database()` 與 `application_name`.
- 已知限制:①`opt.cl` 以 `U&"…"` 書寫者不計長度.②`opt.cl` 之其他限制見 R9.
