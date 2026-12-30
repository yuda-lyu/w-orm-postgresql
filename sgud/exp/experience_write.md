# 累積經驗:`insert` 之 returnList 與關閉失敗

本檔為 `experience.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## pg1205b(`insert` returnList 改方案 B〔混合批 ROLLBACK 後逐筆單列 INSERT 以 rowCount 判定〕、寫入類關閉連線失敗不 reject,2026-12-15 09:37 起;產物在 `tmp/pg1205b/`,結案已清;規則帳本 R20、R23)

- **方案 B 之判定只靠 `rowCount`**:多列 `INSERT … ON CONFLICT DO NOTHING` 之 `rowCount` 為實際插入之列數(非嘗試數),等於批筆數 → 全插入、為 0 → 全略過,其餘即混合;READ COMMITTED 下同交易內後一句看得見前一句之列,故重做之逐筆結果自然含同批重複(首筆 1、其後 0);比對主鍵文字、`SELECT` 子查詢、`RETURNING`、`rowMode` 全部不再需要,`pgq` 之第三參數隨之成為孤兒而一併移除.
- **混合時立即停止第一次交易而不送其後之批**:該交易註定 ROLLBACK,其後之批只多耗時間與副作用;測試之腳本化 `rowCount` 序列須與此流程一致(中間批混合後之第 k 個 INSERT 即重做之第 1 筆),寫腳本時先決定流程再編序號.
- **重做之代價與測試規模**:Docker Desktop 上每句往返約 5 ms(2750 筆混合約 15 秒),故 70000 筆混合案要 6 分鐘以上;多批之混合案改用**寬表**(1000 欄,每批 65 列,200 筆即 4 批),以 `pg.Client.prototype.query` 之暫時包裝記錄語句序列,即可在數秒內於真 PG 驗「第 2 批混合 → 第 3、4 批不送 → 逐筆 200 句」;70000 筆之案只留各批可由筆數判定者(第 1 批全存在、第 2 批全新)驗「不重做」.
- **列級觸發器與序列於第一次交易已發生**:BEFORE ROW 觸發器於衝突偵測之前執行,故混合批之第一次交易已對每一輸入跑過(`nextval` 不回溯),M7 實測序列增 3 + 3、語句級觸發器以提交之交易計(每筆一次);這是使用者裁示 1 明載之行為改變,README〈Breaking changes〉與 JSDoc 已寫.
- **不 reject 之判準取 `!isErr`**:`finally` 內之 `pgClose(client, mode, !isErr)`,`isErr` 為 true(操作已失敗)者維持既有「關閉失敗取代原錯誤、不發 error 事件」(此為既有之怪處,列範圍外發現,未改);`save`/`del` 之逐筆失敗不設 `isErr`,故關閉失敗只走診斷;**`del` 之 `isErr` 為 true 可達**(首版誤判為不可達而把變異 `!isErr → true` 記為等價,外審指出更正):`del` 於連線之後逐筆建句,`Object.prototype` 被資料型汙染時語句核對失敗使整批 reject,由 E2 以 `withDatePollution` 釘住,該變異被殺.**教訓**:宣告「不可達」前先列該函數 `try` 內全部會拋之呼叫(含建句與核對),不只看其回呼內之 `.catch`;宣告等價須附可重跑之證據(§10 第 1 點),讀碼推論不算.
- **自訂變異之錨點**:`mutcheck --custom` 之 `from` 須恰出現 1 次,`genInsert(cl, [v])` 於 `save` 內亦有,需連同前綴(`let mr = genInsert(cl, [v])`)才唯一;多行錨點以 `\n` 書寫,LF 檔直接可用.
- **eslint `multiline-ternary`**:`x ? 多行物件 : null` 會報錯,改 `let list = null; if (…) { list = … }`.
- **eslint 之 `npx` 須明給 glob**:本庫之 `npx` 被包裝,`npx eslint src test/*.mjs` 報 `No files matching the pattern 'src'`;改 `npx eslint "src/*.mjs" "test/*.mjs" "test/tools/*.mjs"`(加引號,由 eslint 自行展開).
- **背景啟動長任務(全套測試迴圈)**:於 Bash 工具以 `nohup bash -c '…' &` 啟動後,工具回報該任務已結束,但 Windows 之 node 子行程仍存活(Git Bash 之 `ps` 看不到 Windows 行程,誤判為已死),另起第二個迴圈即使同一套件多跑 3 次全套(同套件之測試鎖依序,等鎖約 10 分鐘).長任務一律以 `run_in_background` 直接跑 `bash -c '…'`(不加 `&`、不用 `nohup`);啟動第二個之前先以主控之測試鎖 owner 檔或本庫 `tmp/quiet-run/` 之新 log 核對是否已有同名行程;收尾前核對容器與鎖歸零.

## pg1205(`insert` returnList 逐筆結果改由資料庫判定、`createTable` 型別推定、訊息不回顯輸入,2026-12-15 07:11 起;產物在 `tmp/pg1205/`,結案已清;規則帳本 R20–R22;**其文字回比方案已於 pg1205b 移除**)

- **以資料庫判定,不在 JS 端模擬**:`"pk" = $n`(綁定參數取欄位型別,由資料庫解析輸入)加 `"pk"::text`(正規文字)即可得「此輸入指到哪一列」;`INSERT … ON CONFLICT DO NOTHING RETURNING "pk"::text` 只回本次實際插入之列.READ COMMITTED 下同交易內可見自己先前插入之列,故比對語句放在同一交易 COMMIT 之前;同一語句內重複主鍵先到者勝;筆數相等或為 0 時由筆數判定,不多送語句.
- **矩陣之預言機取「資料庫自己的答案」**:主鍵欄型別 × 輸入寫法(新、已存在、同批同寫法重複、同批異寫法重複)598 格,預言機為「對每筆輸入單獨 INSERT … ON CONFLICT DO NOTHING 後回滾」之實際結果,不寫第二套手算(手算與實作同錯時測不到);修前 121 格不符(timestamptz 26/71、date 23/42、uuid 16/34、bigint 16/45、double 15/99、numeric 10/52、timestamp 4/35、char 部分;integer、boolean、text、varchar、citext 0).
- **併發測試避開死結**:兩交易以相反順序插入重疊主鍵會死結(PG 既有行為,整筆 reject、無寫入),首版 M2 即因此紅;改為兩交易以**相同順序**插入重疊之鍵(異寫法),測的是比對正確而非鎖序.
- **改語句文字前先 Grep 釘住它之測試**:`api-write-safety` 有案以正則釘住 `RETURNING "time"$`,只跑 `unit-*` 與新檔時看不到,直到 `mutcheck --custom` 之基準(未給 `tests` 之基準為全套 `npm test`,約 3 分鐘)才紅 1 案;改語句、訊息、常數前先 Grep 全 `test/`(含 api- 與工具檔之 golden)是便宜之做法.
- **互為備援之兩道檢查,變異要各補只有它抓得到之案**:`createTable` 於入口與 `genSqlForCreateTable` 各有一道 `iseobj`;後者只在樣本之 `ownKeys` 於兩次讀取之間改變(Proxy)時才可達,故以 Y6(逐次讓第 j 次讀取回空清單)並斷言每個拒絕之訊息皆為固定詞彙,變異「第二道改回顯」才被殺.另:RETURNING 回傳列形狀檢查在筆數可直接判定時是唯一把關,測試須用「筆數相符而形狀不合」之輸入(列為物件、兩欄、零欄、非字串、`null`),否則被後續比對語句之失敗遮蔽而存活.
- **多重集合在唯一主鍵下不可達,但仍以假驅動釘住語意**:真資料庫不會回同一文字兩次(主鍵唯一),`bag.set(t, 1)` 之變異在真資料庫等價;以假驅動回 `['k','k']` 釘住「每筆輸入各消耗一次」,避免日後有人把多重集合壓成集合.
- **COMMIT 後不得再有會拋錯之步驟**:`{ nIns, list }` 全在 COMMIT 之前算定;以假驅動語句序列斷言(Q4 每個步驟失敗皆 `ROLLBACK` 且無 `COMMIT`;Q5 COMMIT 後只有 `end`);連線之 `finally { pgEnd }` 為既有行為,不納入.
- **getValueType 之邊界**:`2 ** 63` 為可精確表示之 double,故以 `value < 2 ** 63`、`value > -(2 ** 63)`(下界為開區間,見下條 `String(-(2**63))`)比較不產生誤差;int32 以 `<= 2147483647`;`2026-02-30T10:00:00Z` 之判定交 wsemi `istime`(年 `0000` 另排除:PostgreSQL 不收);`Number.isNaN(dateTimeOf(d))` 判無效 Date,Date 以內部槽判定而不呼叫其方法(子類別、帶自有屬性、null 原型、跨 realm 皆為 Date,Proxy 包裝者不是).
- **順改之取捨**:`typeof` → wsemi `isstr/isbol/isnbr`(純 typeof 之等價,**不是** `isnum`:`isnum` 於 NaN 為 false、數字字串為 true,與 `typeof` 不等價);`isScalar` 兩份合一;`Object.keys(x).length` 於 `iseobj` 之後為冗餘而刪,但 `createTable` 須保留「取欄位後零欄」之防線(樣本之鍵於兩次讀取間可變,Y6);**PG4(自寫 Date 判定換 wsemi `isDate`)與 PG7(訊息抽取統一)不改**:34 案 0 差異,但竄改 `Date.prototype.getTime` 時 cvFind 為 true、wsemi 為 false(cvFind 於載入時快取 `getTime`,wsemi 於呼叫時才讀),`msgOf` 語意亦不同,不屬等價.
- **Edit 工具剪去 `old_string`/`new_string` 之尾端空白**:`unit-diagerr` 一處逗號後之空格因此遺失(eslint `comma-spacing` 攔下);改完多檔後跑字元級差異與 eslint,錨點以非空白字元結尾.
- **「映回輸入序」方案之固有限制(外審 sol 重現,真 PG 以逐筆單列 INSERT 為 oracle)**:`"pk" = $n` 取欄位型別但**不套用型別修飾**(`NUMERIC(4,1)` 輸入 `['1.04','1.0']`:資料庫 `[1,0]`、本方案 `[0,1]`);`::text` 在 `extra_float_digits ≤ 0` 下對 `DOUBLE PRECISION` 有損(PG ≥ 12 預設 1,無損,已實測預設相同);BEFORE 觸發器把鍵改寫到他輸入之鍵(`A→Y,B→A`)而命中總數不變時靜默誤標.這些只在「有交錯」(不可由筆數判定)時發生;598 格矩陣之軸取自「型別名 × 輸入寫法」,未取自「方案所依賴之假設」,故全綠仍漏.根本解為「有交錯時 ROLLBACK 後於新交易逐筆 INSERT 以 rowCount 判定」(state.md 待主控裁示 4);本輪依裁示 1 之指定方案不動,以 README 已知限制、`api-returnlist-pk` M5(pending,與資料庫判定相同時轉通過)追蹤.
- **「`null` 比對結果即 fail-closed」行不通**:想把「輸入指不到任何列」一律拒絕以擋型別修飾誤標,但合法情形下(型別修飾使輸入與既有列之儲存值不等、而該輸入本就因衝突被略過)亦指不到列,會把本來正確之呼叫改為拒絕(如 `NUMERIC(4,1)` 既有 `1.0`、輸入 `['1.04','2.0']` 現為正確之 `[0,1]`);已評估而不採.
- **`String(-(2**63))` 為 `-9223372036854776000`**:數值 `-2^63` 可精確表示,但其最短十進位文字逾 int64 下界;pg 驅動以文字綁定數值,故推為 `BIGINT` 之欄寫入被資料庫拒收.掃 int64 兩端 10001 個 double,僅 `-2^63` 一值逾界(上端 `2^63 - 1024` 之文字為 `9223372036854775000`,在界內).BIGINT 下界因此取開區間.
- **單語句綁定參數 ≤ 65535 要涵蓋「單列有值鍵數逾 65535」**:分批只以「每批筆數 = ⌊65535 / 最大鍵數⌋ 至少 1」切,單列自身逾上限無從再切;於 `genInsert` 之後檢 `values.length`,逾者固定詞彙拒絕(PG 本即以欄位數上限拒收,僅提前不回顯);守門只加在 `returnList:true`(`returnPk`),因任務書定「`returnList:false` 之語句、結果不變」,`insertBulk` 與 `returnList:false` 之過寬單列仍照舊送出(`unit-returnlist-seq` Q6 以一案釘住).
- **跑 `mutcheck` 期間 `src/` 被就地變異**:探測、真 PG 重現或另跑 api 測試須取 `<out>/orig/src/*` 之原檔覆蓋進 `src` 副本(`tmp/pg1205/srccopy/`),連同 `test/` 副本一併以 `quiet-run` 跑,不直接 import `src/`;否則可能載入被變異之版本而得錯誤結論.
- **等價證據以「真實檔案之副本」比對,不重寫算式**:判 `cvWrite.mjs:46`、`emitKnex.mjs:29` 之變異是否等價時,第一版探針把原式抄成自己的箭頭函數,兩次抄錯(把 `value >= -(2 ** 63)` 抄成 `!(…)`、把 `chkOrmStr(t) !== null` 抄成 `!(… !== null)`),得到與實情相反之結論;改為把 `<out>/orig/src` 複製成兩份、只在副本以字串置換該處,再 import 兩份比對同一語料(`probe-m327b.mjs`、`probe-m347.mjs`),才可重跑.動手前先以 Grep 讀實際原式再寫探針.
- **`mutcheck` 之完整性比對監看 `test/` 全樹**:未給 `--test-files` 時,跑期間編輯不在 `--test-cmd` 內之 `api-` 測試或 `test/tools/` 夾具也判離開碼 4;長跑(全範圍 57 分鐘)期間只寫 `tmp/`、報告與文件,測試之補強留到結束後;補案後以 `--rerun --ids`(行未位移者)、`--at <檔:行-行>`(行位移者,依 `file|line|col|op|text` 對應不到即 gone)與 `--custom` 定向重跑.
