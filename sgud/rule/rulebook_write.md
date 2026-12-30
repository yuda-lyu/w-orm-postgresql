# 規則帳本:寫入

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## R7 寫入路徑之值(Q6;T1、T2)

- 規則:(T1)insert、insertBulk、save(autoInsert)之 INSERT 改為手寫參數化 SQL(`src/cvWrite.mjs` 之 `genInsert`,輸出格式(沿用 mongo-sql 版之格式):`insert into "表" ("k1", "k2") values ($1, $2), ($3, DEFAULT)`,null 為字面 `null`,undefined 為 `DEFAULT`),所有值以綁定參數送出,物件值由 pg 序列化(`JSON.stringify` 或其 `toPostgres`);`insert`、`insertBulk` 由本套件自行序列化者只有 JSON 欄之陣列(R28 S74),`save` 之 JSON 欄為物件與陣列(R33),皆恰一次;原型上之存取器不執行(R32);不經任何 SQL 產生器之值輔助(舊 mongo-sql 版之 `values` 輔助以 `'type' in value`(對含自有或繼承 `type` 屬性之物件、Date、陣列、Buffer 皆成立)判定為子查詢,該行為已不可達);欄名以雙引號引用並將內含雙引號加倍(原逐字拼接,含雙引號之鍵會破壞語句).(T2)`save(…,{autoInsert:false})` 之 UPDATE 改為手寫參數化 SQL(`genUpdate`,全文見 R26),所有值以綁定參數送出;欄名鍵須為識別字(`cvColumns`,同 R1 欄名文法之識別字部分),否則於任何寫入之前整批 reject(`invalid data[k]: …`);無可更新欄位者視為內容相同(R26,原為 `ok:0`、`no column to update`).(註:mongo-sql 已於第 58 項移除,本節提及 mongo-sql 者為沿革.)
- **`insert(…, {returnList:true})` 之逐筆結果**:改由資料庫判定(pg1205,2026-12-15),見 R20;原 `genInsertList`、`normPk`、`pgBools`(於 JS 端模擬主鍵型別轉換)已刪除.
- DDL(`createTable`)、`ON CONFLICT`、`RETURNING` 之識別字內插(原 T3)已於 run03 納入規則,見 R9;INSERT 資料鍵含 NUL/孤立代理字元之檢核(W7)亦在 `genInsert`(R9).
- 測試:`unit-cvwrite`(`genInsert` 固定期望字串、`quoteTable` 手寫對照表、原型汙染、欄名引用)、`api-write-safety`(W1、W2、W3).

## R20 `insert(…, {returnList:true})` 之逐筆結果以資料庫之判定為準(pg1205,2026-12-15;使用端回報;S44–S48)

- 規則(**方案 B,pg1205b,2026-12-15,使用者裁示 1**):逐筆 `nInserted` 不由 JS 端模擬主鍵欄之型別轉換與相等判定(原 `normPk`、`pgBools` 已刪),亦不以主鍵文字回比(pg1205 之 `RETURNING "pk"::text` 與 `"pk" = $n` 比對方案〔`listOfInserted`、`MAX_MATCH`、`isTextRows`〕已移除,其固有限制 M5 五案隨之消失),而由資料庫以**逐筆 INSERT 之 `rowCount`** 於**同一交易內、COMMIT 之前**給出:
  - S44 各批照常送出 `INSERT … ON CONFLICT (pk) DO NOTHING`,語句與 `returnList:false` **逐字相同**(無 `RETURNING`、無 `rowMode`),以該批 `rowCount` 判定.
  - S45 `rowCount` = 該批筆數 → 該批全為 1;`rowCount` = 0 → 該批全為 0;**兩者不多送語句**(筆數即可判定;逐批判定,各批結果依批序串接).
  - S46 任一批 `0 < rowCount < 該批筆數`(混合)→ 單看筆數無從知道是哪幾筆:**立即(其後之批不再送出)`ROLLBACK` 整個交易 → 新 `BEGIN` → 依輸入序對每筆輸入各送一個單列 `INSERT … ON CONFLICT (pk) DO NOTHING`(僅含該列自有之鍵;缺鍵於多列語句為 `DEFAULT`、於單列語句為不列該欄,語義相同)→ 各句 `rowCount`(1 插入、0 略過)為該筆結果、其和為 `nInserted` → 全部成功才 `COMMIT`**;結果與筆數取自實際提交之交易,第一次交易之筆數不參與(`nIns`、`flags` 於重做前重設).
  - S47 失敗即回滾:驅動拋錯原樣(經 `pgRun` 之 `diag.err`);`rowCount` 不是 `0..該句筆數` 之整數(首次交易之批:`Number.isInteger`、`≥ 0`、`≤ 該批筆數`;重做之單列:恰 0 或 1)→ 固定訊息 `invalid insert: can not match the inserted rows to the input`(`MSG_BAD_MATCH`,**僅剩此一用途**,不回顯輸入);重做之 `ROLLBACK`、第二個 `BEGIN`、逐筆 INSERT、`COMMIT` 任一步失敗皆由 `catch` 之 `ROLLBACK`(失敗吞掉)收束後原錯誤 reject,序列不含 `COMMIT`.
  - S48 **COMMIT 成功之後不得再有會拋錯之運算或語句**:`{ nIns, list }` 於 COMMIT 之前算定,COMMIT 之後只回傳;連線關閉之失敗見 R23(不 reject).
  - S51 單列寬度守門(外審#10):`returnList:true`(`insertBatches` 之 `returnPk`)者,`genInsert` 組出之單一語句綁定參數 > 65535(依筆數切批後只可能為單一筆之有值鍵數逾 65535)時,於送出該列所在之批之前拋固定詞彙 `invalid insert: too many columns`(其前已送出之批隨交易 `ROLLBACK`,不 `COMMIT`),由 `insertBatches` 之 catch `ROLLBACK` 後 reject.**`returnList:false` 與 `insertBulk` 不變**.重做之單列語句參數數不多於該列於批內者,故重做階段不須再檢(`nCols` 為全資料之最大欄數,`nPerBatch` 之切法使任一批之單列有值鍵數 ≤ 65535 或批為單列).
  - `returnList:false` 之語句、結果與效能不變.
- **行為改變(README〈Breaking changes〉已載)**:①混合批之呼叫其語句數 = 輸入筆數 + 第一次交易之批數 + 交易控制語句,與輸入筆數同階;②語句級觸發器之觸發次數隨語句數而變(混合時每筆一次);③第一次交易中之列級觸發器與 `nextval` 於 `ROLLBACK` 之前已發生而不復原;④結果對應第二個(實際提交之)交易.
- 站點全集:`rg -n "RETURNING|listOfInserted|MAX_MATCH|isTextRows|rowMode|MSG_BAD_MATCH|MSG_TOO_WIDE" src/WOrmPostgresql.mjs`(判準:`RETURNING` 於 `insertBatches` 為 0 處〔`save` 之 `RETURNING (xmax = 0)` 另案〕、`listOfInserted`/`MAX_MATCH`/`isTextRows`/`rowMode` 為 0 處、`MSG_BAD_MATCH` 2 處使用〔首批筆數不可用、重做單列筆數不可用〕、`MSG_TOO_WIDE` 1 處使用〔S51〕);`rg -n "normPk|pgBools|genInsertList" src test` 須為空(判準:無).
- 測試與指令:
  - `npx mocha test/unit-returnlist-seq.test.mjs --timeout 180000`(假驅動,不需 docker):Q1 returnList:false 語句不變(部分插入不重做、不可用之筆數照舊加總而不拒絕);Q2 各批筆數可判定者語句與 `returnList:false` 逐字相同、不多送、無 `RETURNING`/`rowMode`;Q3 混合 → `BEGIN, INSERT, ROLLBACK, BEGIN, 逐筆 INSERT…, COMMIT` 序列、單列語句全文與值(數字/字串/Date/布林)、各筆缺鍵/null/undefined 之欄、2500 筆、50000 筆分 3 批而第 2 批混合(第 3 批不送)、重做結果取自重做、什麼算混合(1/2、2/3 重做;0、全、全不重做);Q4 每一步失敗(首批 INSERT、第一個 ROLLBACK、第二個 BEGIN、逐筆第 j 筆、COMMIT)序列皆以 `ROLLBACK` 結束且無 `COMMIT`,收束之 `ROLLBACK` 自身失敗時仍 reject 原錯誤,筆數不可用之固定訊息逐案(首批 8 種〔含比筆數多 1〕、重做單列 10 種);所有交易控制語句為 null 原型、`queryMode` 為 `extended`、綁定值為 `[]`;Q5 COMMIT 之後只有 `end`;Q6 單列逾 65535 有值鍵之固定訊息(S51;恰 65535 照送、`returnList:false` 不變、寬列在窄列之後者窄列之批已送出而 `ROLLBACK`、不 `COMMIT`).
  - `npx mocha test/api-returnlist-pk.test.mjs --timeout 900000`(需 docker,容器 `worm-test-pg-returnlist`、埠序號 9):M1 矩陣(`test/tools/pkMatrix.mjs`,主鍵欄型別 × 輸入寫法〔新/已存在/同批重複同寫法與異寫法〕598 格,預言機為「對每筆輸入單獨 INSERT 後 ROLLBACK」,方案 B 下 **0 格不符**〔pg1205 修前 121 格、舊比對方案 5 案不符〕);M2 併發(兩交易同序插入重疊鍵、異寫法);M3 觸發器改寫主鍵(全插入、全未插入、混合為資料庫逐筆判定);M4 大批次(2750 筆混合批〔每第 3 個已存在、每第 10 個重複、寫法混用〕;70000 筆跨 65535 參數上限而兩批各由筆數判定〔不重做〕;1000 欄寬表每批 65 筆、第二批混合而逐筆重做;後批失敗全回滾);**M5 五案(`NUMERIC(4,1)` 兩案、`TIMESTAMPTZ(0)`、`extra_float_digits=0` 之 `DOUBLE PRECISION`、改寫主鍵之 BEFORE 觸發器 `A→Y,B→A`)為一般通過案**(逐筆結果與表內容皆等於預言機,含混合守衛〔案例確為混合批〕);M7 重做於真 PG 之觸發器行為(列級觸發器兩交易皆跑、語句級觸發器依提交交易之語句數、序列已耗用不復原、重做失敗全回滾、首批失敗無重做).
  - 變異:見本節末〈變異結果〉.
- 已知限制:①連線關閉失敗見 R23(不 reject);COMMIT 之確認訊息於傳輸中遺失(伺服端已提交而客戶端未收到)無從消除,其現象為 COMMIT 那一句 reject;②兩交易以相反順序插入重疊之主鍵會死結(PostgreSQL 既有行為,整筆 reject、無寫入);③`save` 之 `RETURNING (xmax = 0)` 不在本規則範圍,另案;④混合批之代價(語句數與輸入筆數同階)為方案 B 之取捨(使用者裁示 1);⑤`insertBulk` 單列逾 65535 值仍照送(範圍外,見 state.md).
- 方案 B 之後已不適用之舊限制(pg1205 外審 sol 重現者):(a)型別修飾欄、(b)有損 `::text`、(c)改寫主鍵之觸發器、(d)分批間他交易刪除既有列、(e)`SELECT` 相等異於仲裁索引/資料表繼承/RLS/`search_path`——此五類皆源自「以 `RETURNING "pk"::text` 與 `"pk" = $n` 映回輸入序」,方案 B 不比對主鍵、不送 `SELECT`,故不再存在((a)(b)(c) 於 M5 轉為通過案;(d)(e) 無對應語句).

### 變異結果(R20、R23 共用;pg1205b,工具 `mutcheck.mjs`,測試範圍 `unit-returnlist-seq`、`unit-end-after-write`、`unit-diagerr`、`unit-diaglog`)

- 本節變異代號(A、B、C、S、P、R、M 加序號)為本輪自訂或機械變異之編號,與規則編號 S1–S54 無關(如變異 S11 為 `del` 之 `done` 恆真,規則 S11 為壞 find 之時序).
- **自訂變異 50 項**(混合判定與早退 A01–A16、筆數檢核 B01–B06、回滾/寬度/`returnPk` C01–C06、六個寫入站點之 `pgClose` 還原為 `pgEnd`/`done` 恆真/`mode` 錯寫 S01–S14、`pgClose` 內部 P01–P06、讀取類誤用 `pgClose` R01–R02):首輪 `killed 45/50 survived 4 timeout 1`.處置:
  - A10(重做之單列語句改為整批,同步逾時):Q3 小案先於 50000 筆案轉紅;補跑(`--bail`,只跑 `unit-returnlist-seq`)被殺.
  - C02(收束用之 `ROLLBACK` 失敗覆蓋原錯誤)存活 → 補案 Q4〈the ROLLBACK that follows a failure fails too〉,被殺.
  - C06(`returnPk` 為 false 者亦走筆數判定)存活 → 補案 Q1 兩案(部分插入不重做、不可用筆數不拒絕),被殺.
  - A08(重做之 `nIns += 1`)存活 → **等價**(見下).
  - S11(`del` 之 `done` 恆真)存活 → 原判等價,**外審 F01 指出為誤判**(整批性失敗於連線之後可達,見下)→ 補案 E2〈del: a whole-batch failure after connecting …〉,被殺.
- **機械變異 148 項**(`--at`:`pgClose` 611–627、`insertBatches` 675–797、`insert` 之呼叫 1338–1363、六個關閉站點):首輪 `killed 137/148 survived 11`.處置:
  - `await` 刪除 7 項(`pgClose` 內 `!done` 分支與六個站點之 `await pgClose`)存活 → 補案 `unit-end-after-write` E5(end 延後完成之驅動,settle 時須已關閉,resolve 與 reject 各路徑皆然),重跑被殺.
  - 重做之 `ROLLBACK`、第二個 `BEGIN` 之綁定值 `[]` → `undefined` 2 項存活 → 補 Q3 斷言(所有交易控制語句之 `values` 為 `[]`、`queryMode` 為 `extended`),重跑被殺.
  - 重做之 `nIns = 0` → `1`/`-1` 2 項存活 → **等價**(見下).重跑 `killed 9/11 survived 2`.
- **最終一輪**(對定稿之 `src` 與測試):自訂 51 項(含 A17 `-0` 不正規化)`killed 50/51`(存活 A08 等價;S11、A17 被殺);由外審 F02、F05 導出之自訂 8 項(N01/N02 去 `save`/`del` 之 `client !== null` 保護、N03 筆數上界 `size+1`、N04/N05 逐筆有 `ok:0` 時改為 reject、N06 `list` 移到 `COMMIT` 之後、N07/N08 重做之 `ROLLBACK`/`BEGIN` 設定物件改一般原型)`killed 7/8`(存活 N06 等價);機械 156 項(同範圍)`killed 153/156`(存活 M076、M077 等價,逾時 M063 以 `--rerun --ids M063 --bail` 重跑被殺).
- **等價之理由與可重跑之證據**:
  - **N06(`list` 於 `COMMIT` 前或後建構)**:`list` 由純 JS 物件字面量與 `flags.map` 組成,不呼叫驅動或使用端程式,物件字面量之建構不觸發 `Object.prototype` 之 setter,故前後結果與例外面相同;建構早於 `COMMIT` 為設計(`COMMIT` 後不得有會拋之運算),寫於程式註解.證據:`mutcheck --custom <N06 規格>`(`expect: survived`).
  - `nIns`(A08、重做之 `nIns = 0` 兩項):重做階段只在 `returnPk` 為 true 時可達,而 `insertBatches` 之呼叫處恰兩個:`insert`(`returnPk` 即 `returnList`;為 true 時 `res = list`,`nIns` 只在 else 分支取用)與 `insertBulk`(`returnPk` 預設 false).故重做階段之 `nIns` 不經任何公開路徑可見;保留之目的是令 `insertBatches` 之回傳值於兩種形態皆為「實際提交之交易所插入筆數」.證據:`rg -n "insertBatches\(|nIns" src/WOrmPostgresql.mjs`.
  - **S11(`del` 之 `done` 恆真)不是等價變異**(更正:首版誤判為不可達,由外審 F01 指出):`del` 於連線之後逐筆建句(`buildDelete`,`src/WOrmPostgresql.mjs` `del` 之 `pmSeries` 回呼),`Object.prototype` 被資料型汙染時建句後之語句核對失敗(`invalid find: internal statement check failed (statement check)`)使 `pmSeries` reject,`isErr` 為 true 且 `client !== null`,走 `pgClose(client, 'del', false)`.觸發法同 `unit-diagerr` O16(以 `Object.prototype.isRawInstance` 之 getter 就地改寫 knex 所讀之 Date,共用 `test/tools/fakePg.mjs` 之 `withDatePollution`),輸入為 `w.del({ id: <Date> })`.該案之斷言:關閉失敗時 reject 為關閉失敗之值(`28P01`)、**不送** `client end failed` 診斷;S11 變異使其多送一則診斷、改以核對失敗之訊息 reject,而轉紅(補案後以 `mutcheck --rerun` 重跑確認被殺).證據:`rg -n "withDatePollution" test`.

## R34 工作量與欄數、列數成正比(2026-12-29)

- 欄型別由預讀結果之 `fields` 建一次「欄名 → 型別」對照表(`columnTypes`),`unfitOf`、`jsonArrays`、`jsonTexts`、`isSameStored` 共用;不得於逐欄之迴圈內走訪 `fields`.
- `insertBatches` 之分批:一句之每一列皆列出該批各列欄名之聯集(缺者為 `DEFAULT`),故以「該批列數 × 欄名聯集數 ≤ 65535」逐列累計;單列必可自成一批.各列欄名相同者,分批與只計各列自身之欄數者相同.
- 盤點:`rg -n "fields\.find|columnTypes\(" src`(`fields.find` 為空;`columnTypes(` 定義 1、使用 2).
- 測試:`unit-workload`(1,000 欄之比對次數;每列 2 欄而欄名各異之 800 列,語句總長).
