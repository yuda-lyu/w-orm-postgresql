# 規則帳本:測試容器、案例表閘門、變異與盤點指令

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## R15 測試容器與埠(第 58 項 D10 / R9;第 88 項;S19)

- 規則:`test/tools/pgContainer.mjs` 之 `PORTS` 表登錄容器名 → 埠序號(實際埠 = base + 序號,base 預設 8451,環境變數 `WORM_TEST_PORT_BASE` 確定性整段平移並使容器名帶 `-<base>` 後綴,供同機多工作區並行,須為 8000–48992 之整數);表外名稱 `throw`(不退回隨機);`docker run` 綁 `127.0.0.1`;埠被占用時丟出明確訊息;新增 api- 測試檔須在表內登錄一行(`api-container-cleanup` 讀檔斷言每個 `let ctName` 皆已登錄且互異).
- **第 88 項**:啟動前清殘留與結束移除一律 `docker rm -f -v <名>`(postgres 映像宣告 VOLUME,`--rm` 之自動移除與手動 `rm -f` 競爭時不帶 `-v` 會遺留懸置匿名 volume,C: 槽曾因此剩 0 位元組);`api-container-cleanup` 以容器實際掛載之 volume 名稱逐一驗證收尾後 `docker volume inspect` 失敗(含「同名殘留容器被下一次 startPg 清掉」).回驗(run02):全套測試前後 `docker volume ls -q -f dangling=true | wc -l` 皆為 0;變異 M24(拿掉 `-v`)使 `api-container-cleanup` 轉紅.
- 不得執行 `docker volume prune`/`docker system prune` 等全域清理(屬主控);不動使用者既有容器(`postgresql-worm`、`mssql-worm`).
- 他套件之埠登錄表由主控另訂.

## R16 案例表閘門(轉換期工具,非永久測試)

- 位置(repo `tmp/cases/`,受 ignore):`cases.mjs`(固定資料表 `wcase` 14 列 15 欄與全部案例產生器)、`run-cases.mjs`(對公開 API 逐案記錄 JSON;**單欄單運算子形狀之 find 另以手寫 SQL 直連 PG 取得獨立預言機結果 `orc`**,不經被測套件)、`classify.mjs`(新舊差異依規則歸類,**未歸類須為 0**;驗 `evErr`、`unchanged`、`unchangedFull`〔整表全欄快照,第 3 次執行外審 sol 起〕、`chg`、`after`、`s1`、B 獨有 id、**id 不得重複**、ok 之 sel 的 `n` = ids 筆數 / del 的 `n`、`nDeleted` = deleted 筆數、錯誤類別;歸類規則驗「新結果 = 預期結果」而非僅看舊結果或 id 前綴;**預言機落差帳**:預言機成功而新結果被拒、或 SQLSTATE 不同者,只許兩類——`O-BOOL`(find 值為布林,字面值 `IS TRUE`/`>= TRUE` 契約 R11,HEAD 同)與 `O-FIELD`(欄名白名單/系統欄/函數名欄之設計決定),其餘為未歸類,且全表時兩類格數須等於已知值〔O-BOOL 167、O-FIELD 105〕)、`merge.mjs`、`mkdbs.mjs`、`gate.mjs`(一鍵:4 組並行 + 2 時區子集 + 合併 + 歸類)、`mk-fixtures.mjs`(閘門自驗)、`axes-diff.mjs`(補充軸:視圖/分區表/繼承表/`?` 與 `$1` 表名/enum char timestamp smallint real bytea domain int[] interval COLLATE,HEAD 對新實作並列)。HEAD 基準 `out-head-all6.json`(6765 記錄 / 13491 格;由 `out-head-all5.json` 把 logic 組以修正後之邊界案重跑覆蓋),時區 HEAD 基準以同一版 runner 重跑(`out-head3-{utc,ny}.json`;HEAD 原始碼 `git show HEAD:src/*.mjs` 置 `tmp/head2/src`,mongo-sql 裝於 `tmp/head2/node_modules`)。
- 跑法(並行須各自 `CREATE DATABASE`):`node tmp/cases/gate.mjs v8`(內部即 `run-cases.mjs --src src/WOrmPostgresql.mjs --out … --port 9081 --db wbN --groups <群組>`;群組 `top,scalar,scalar2,inset,logic,field,wsemi,order,pk,cache,tbl,pkname,legacy44,shape,wkeys`;時區子集 `--groups scalar,scalar2,inset,pk --only Date --tz UTC|America/New_York`);歸類 `classify.mjs <基準> <新> --md <輸出>`。
- 歸類規則之判準(run02 強化,外審 opus F1 / minimax 竄改夾具之實證:run02 初版 C1/C4/C9/C10/C11 只看舊結果,新結果可為任意值而仍「未歸類 0」):C1 新結果須等於獨立預言機(ids/刪除集合相同;預言機為 PG 錯誤者須為同 SQLSTATE;無預言機之格須為非文字欄對 $..$ 字串之 22P02/22007 型別錯且資料不變);C2 須為 PG 回報欄不存在(select 42703)且資料不變;C3 訊息須指名該系統欄;C4 須為 PG 回報欄不存在或 $in:[] 之空結果;C5/C5A 須為 `invalid order: unsupported column name`;C7/C8 須與 plain 表同形且 `after` 相同;C9 `pkname:Infinity` 之各格與終表須與 `pkname:time` 之新結果除欄名外相同、`pkname:system` 須為建構拋指名系統欄之訊息且無操作格;C10 訊息須為 `invalid data[k]|createTable: unsupported column name` 且 `after` 與 HEAD 相同;C11 text 主鍵表以 HEAD 種子精確比對(byPk 列、del 殘列、save 終表 x=99 僅該字面主鍵列),其他型別與 `'a'` 同形;INFO 限同 SQLSTATE 且訊息僅為已知措辭差(`column t.c does not exist` → `column "c" does not exist`);讀取類格 `unchanged` 不得為 false(規則命中路徑亦然);C2/C4 之 PG 訊息須指名被查詢之欄(`column "<欄>" does not exist`)、C5/C5A 須指名被拒之 order 鍵、C10 須指名被拒之欄(外審 minimax G1);**wsemi 共用案例表自帶之獨立期望納入閘門**(外審 minimax G2):`expect=REJ` 案須為 `invalid find:` 拒收;OK/ALL 案新結果成功者命中/刪除集合須等於 `want`(`ids.sql`),被拒者僅 `schema:true` 案(15 案)可被 PG 拒。另**全域預言機交叉驗證**:凡有 `orc` 之格,新結果為成功者其命中/刪除集合須等於預言機(含 SAME 格,故「退回 HEAD 缺陷行為」亦會轉紅)。
- 結果:見下〈案例表閘門最終結果〉。
- 閘門自驗(`mk-fixtures.mjs`,28 個竄改夾具,每個都須使未歸類 > 0):evErr 竄改、C11(byPk 他列、byPk x 錯、del 殘列、save 全表、)、新增獨有 id 與 s1:false、C1(sel/del 改整表命中)、C9(ctor 訊息、多餘操作格、Infinity del 刪光、終表被改)、C10(訊息、`after`)、C4(整表命中)、C3(不指名)、C2/HEAD 缺陷重現(由預言機轉紅)、預言機(SAME 格少一列)、S1 不一致、C7 `after`、讀取類 `unchanged:false`、INFO 格 SQLSTATE 改變、C2/C10/C5 指名別的欄/鍵、wsemi 共用案例表獨立期望(OK 案命中集合被改、REJ 案被接受、非 schema 案被拒)。**改 `classify.mjs` 或 runner 之記錄規則後,受影響群組兩邊(HEAD 基準與新結果)都要用同一版 runner 重跑,並重跑自驗**。

## 案例表閘門最終結果(第 3 次執行 v10:定稿實作 vs HEAD `8133f58`;工具 `tmp/cases/gate.mjs v10`;歷程 v8 → v9〔wsemi 組加註 `schema` 旗標重跑〕→ v10〔外審 sol 後 `src/emitKnex.mjs`、`buildSql.mjs`、`WOrmPostgresql.mjs` 有改,整表重跑;runner 加整表全欄快照 `unchangedFull`、預言機改在 select 之前取得;歸類器 patch 4〕)

- **v10 結果**:13491 格 / 6765 記錄,差異歸類格數與 v8/v9 完全相同(C1 174、C2 57、C3 63、C4 13、C5A 24、C5 2、C11 38、C7 10、C8 1、C9 15、C10 13),INFO sel 82 / del 78,**未歸類 0**;S1 6016 格 0 違反;預言機 4087 格;`unchangedFull` 6333 格 0 為 false;預言機落差帳 O-BOOL 167、O-FIELD 105(外審 sol F02:原敘述「預言機相符」只對新結果成功者成立,此帳把「預言機成功而新結果被拒/SQLSTATE 不同」的 272 格〔含 del〕明文歸類,其餘類別一律未歸類);時區 UTC / New_York 各 1260 格 0 差異;閘門自驗 **36** 個竄改夾具全轉紅(新增 8 個:order 合法鍵被拒、order Infinity 空結果、C1 del 無關錯誤、sel.n 不符、重複 id、del 計數不符、新舊同錯〔預言機落差〕、整表全欄快照改變;其中前 5 個與新舊同錯、全欄快照在舊歸類器下為 0)。以下數字為 v9 時記錄,v10 相同。

- 13491 格(6765 記錄)。差異全落已裁示之變更類(格數;判準見 R16):C1 174、C2 57、C3 63、C4 13、C5A 24、C5 2、C11 38、C7 10、C8 1、C9 15、C10 13(共 410);INFO(僅 PG 訊息措辭差,同 SQLSTATE)sel 82 / del 78;**未歸類 0**。
- **全域獨立預言機**:4087 格有預言機(預期成功 1556、預期 PG 錯誤 2531),新結果成功者之命中/刪除集合皆等於預言機;S1 不變式 6016 格 **0 違反**;UTC 與 America/New_York 各 1260 格對同版 runner 重跑之 HEAD **0 差異**。
- 補充軸 `axes-diff.mjs`(外審 opus 提供,38 案):36 同、2 差(C3、C8 同型)。
- wsemi 共用案例表 255 案之獨立期望(REJ 178、OK 74、ALL 3;schema 允許被 PG 拒 15)全數相符;閘門自驗 28 個竄改夾具全數轉紅;歷程:run02 初版歸類器對 C1/C4/C9/C10/C11 之竄改夾具為「未歸類 0」(外審 opus、minimax 實證),已收緊並加入預言機後重跑(v7 → v8)。邊界案 `params-65535-exact`/`params-65536`/`in-65535-params` 原實為 55535/55536/50002 個參數(標籤誤,外審 opus F7),已改為 65535/65536/65535 並重跑 HEAD 之 logic 組(`out-head-all6.json`)。

## 變異驗證結果(run02;工具 `tmp/mut/run.mjs`、清單 `tmp/mut/mutants.mjs`)

(見下表;每個變異體在 `tmp/mut/<id>/` 之 src/test 副本上施作,先跑 `unit-*`,全綠再跑 `api-*`;任一失敗即「殺死」.)

基準 M00(無變異,同一套件副本與同一跑法):unit 742 過 / 0 敗;api 1072 過 / 0 敗。變異 50 個:殺死 50、存活 0(M01–M46 基準為 unit 742 / api 1072;M47–M50 於第 3 次執行以 1820 案版本施作,基準全綠).

| 變異 | 方案 | 內容 | 結果 | 失敗案數(unit / api)| 首個轉紅之測試 |
|---|---|---|---|---|---|
| M01 | ①+主控 | 拿掉 verifySql(out() 不呼叫) | 殺死 | 2 / 未跑(unit 已紅) | 1) buildSql: no global prototype is touched, and polluted prototypes never change the SQL silently (E7, R2) sh |
| M02 | ② | verifySql 不比對 values(相等判定恆真) | 殺死 | 1 / 未跑(unit 已紅) | 1) verifySql: the statement must be the one derived from the IR (E2, E6) should reject values that differ from |
| M03 | ③ | whereNull 改 where(c,"=",null)(knex 產生 = $1 [null]) | 殺死 | 72 / 未跑(unit 已紅) | 1) buildSql: exact SQL and values per IR node (E4, node semantics table) should build select for [null-eq] (nu |
| M04 | ④ | 布林等值改回 = TRUE/FALSE(運算子重新解析) | 殺死 | 26 / 未跑(unit 已紅) | 1) cvFind: accepted finds produce the hand-written SQL and values (S4) should get the hand-written SQL and val |
| M05 | ⑤+主控 | 取消表別名 "$t" | 殺死 | 201 / 未跑(unit 已紅) | 1) cvFind: accepted finds produce the hand-written SQL and values (S4) should get the hand-written SQL and val |
| M06 | ⑥ | 系統欄清單少 1 個(cmax) | 殺死 | 6 / 未跑(unit 已紅) | 1) cvColumns: data keys of UPDATE must be bare identifiers (W2) should throw unsupported column name for "cmax |
| M07 | ⑦ | 空 in 不產生恆假(改 whereIn(c, [])) | 殺死 | 9 / 未跑(unit 已紅) | 1) cvFind: accepted finds produce the hand-written SQL and values (S4) should get the hand-written SQL and val |
| M08 | ⑧ | maxParams 計數少算 in 元素 | 殺死 | 8 / 未跑(unit 已紅) | 1) lowerFind: bound-parameter counting and opt.maxParams (L6) should count 1 per cmp and 1 per in element, 0 p |
| M09 | ⑨ | lowerFind 以索引指派取代 defineProperty | 殺死 | 2 / 未跑(unit 已紅) | 1) lowerFind: immune to prototype pollution and index setters (L9) should produce the same IR while an Array.p |
| M10 | ⑩ | order 方向未正規化為小寫 | 殺死 | 3 / 未跑(unit 已紅) | 1) cvOrder (S7, S14) should return an ordered array of null-prototype {c, dir, nulls} items (dir lower-cased,  |
| M11 | ⑪+主控 | order 收回接受 ->/->>/#>/::(cvOrder 放行) | 殺死 | 7 / 未跑(unit 已紅) | 1) buildSql: order is built from fixed literals (E5) should not accept JSON-path or cast keys (order keys are  |
| M12 | ⑫ | emitKnex isScalar 恆真 | 殺死 | 1 / 未跑(unit 已紅) | 1) buildSql: emitKnex re-checks identifiers and values (E1, defence in depth) should reject non-scalar values: |
| M13 | ⑬ | cmp 的 != 寫成 = | 殺死 | 82 / 未跑(unit 已紅) | 1) cvFind: accepted finds produce the hand-written SQL and values (S4) should get the hand-written SQL and val |
| M14 | ⑭ | IR 單項不展開(語意等價;IR 契約層應轉紅、公開行為層不應轉紅) | 殺死 | 84 / 未跑(unit 已紅) | 1) lowerFind: node semantics table (hand-written expectations, L1–L5 L10) should lower [eq-string] (cmp eq) to |
| M15 | ⑮ | 63 bytes 欄名檢核移除 | 殺死 | 9 / 未跑(unit 已紅) | 1) cvColumns: data keys of UPDATE must be bare identifiers (W2) should throw unsupported column name for "cccc |
| M16 | 主控 | 系統欄拒收整段移除 | 殺死 | 27 / 未跑(unit 已紅) | 1) cvColumns: data keys of UPDATE must be bare identifiers (W2) should throw unsupported column name for "ctid |
| M17 | ⑳ | verifySql 由詞彙序列改為多重集合(排序後比對) | 殺死 | 5 / 未跑(unit 已紅) | 1) verifySql: the statement must be the one derived from the IR (E2, E6) should reject a tampered statement: r |
| M18 | ⑲ | 建句移到建立 pg.Client 之後(S11) | 殺死 | 0 / 2 | 1) whitelist: a bad find sends nothing to PostgreSQL (S11) should construct, connect and query when the find i |
| M19 | ㉒ | verifySql 對 order 單獨失敗仍報 invalid find | 殺死 | 1 / 未跑(unit 已紅) | 1) verifySql: the statement must be the one derived from the IR (E2, E6) should name order as the failing part |
| M20 | ㉑ | 表名經 knex raw 解析(不用佔位詞) | 殺死 | 1 / 未跑(unit 已紅) | 1) buildSql: table names are never parsed by knex (E4) should render table "we?rd" as "we?rd" with the fixed a |
| M21 | 主控 | 欄位改回帶別名限定("$t"."c")+ verifySql 拿掉(第 76 項機制失效) | 殺死 | 197 / 未跑(unit 已紅) | 1) buildSql: exact SQL and values per IR node (E4, node semantics table) should build select for [eq-string] ( |
| M22 | 主控 | 布林 $ne 未反相(IS TRUE 對 $ne:true) | 殺死 | 67 / 未跑(unit 已紅) | 1) buildSql: exact SQL and values per IR node (E4, node semantics table) should build select for [bool-ne-true |
| M23 | 補 | or 連接誤為 and(orWhere 旗標恆 false) | 殺死 | 82 / 未跑(unit 已紅) | 1) buildSql: exact SQL and values per IR node (E4, node semantics table) should build select for [or] (or): |
| M24 | 第88項 | 測試容器收尾不帶 -v(遺留匿名 volume) | 殺死 | 0 / 2 | 1) container cleanup: anonymous volumes are removed with the container (item 88) should remove every anonymous |
| M25 | R4 | checkPk 重新拒收首尾 $ 主鍵 | 殺死 | 0 / 7 | 1) write: pk values that start and end with "$" are ordinary literal values and never hit other rows (S6, was  |
| M26 | R8 | cvKey 不忽略來源路徑 p | 殺死 | 2 / 未跑(unit 已紅) | 1) cvKey: cache keys distinguish values that JSON.stringify would merge (S8) should ignore the source path p o |
| M27 | R8 | pgq 移除 queryMode extended | 殺死 | 0 / 2 | 1) write: statements use a null-prototype extended-protocol query config (no stacked statements, no polluted p |
| M28 | 補 | $ne:null 誤為 is null(not 恆 false) | 殺死 | 10 / 未跑(unit 已紅) | 1) lowerFind: node semantics table (hand-written expectations, L1–L5 L10) should lower [null-ne] (null not) to |
| M29 | R12 | 宣告之 PG 預設 maxParams 改為 65536(多放 1 個) | 殺死 | 4 / 未跑(unit 已紅) | 1) cvFind: unsupported or untranslatable finds throw (S2 S3 S5) should throw when total bound parameters excee |
| M30 | 補 | withCleanProto 式修改全域原型的反例:建句前清除 Object.prototype 非標準成員且不還原 | 殺死 | 4 / 未跑(unit 已紅) | 1) buildSql: no global prototype is touched, and polluted prototypes never change the SQL silently (E7, R2) sh |
| M31 | 補 | save UPDATE 之 WHERE 改回表限定欄名 | 殺死 | 0 / 1 | 1) write: pk and find conditions are sent with unqualified column names and the table alias "$t" (selectByPk,  |
| M32 | 補 | cvOrder 丟棄 nulls first|last | 殺死 | 7 / 未跑(unit 已紅) | 1) buildSql: order is built from fixed literals (E5) should render direction and nulls placement: |
| M33 | 補 | emitOrder 方向恆為 asc | 殺死 | 56 / 未跑(unit 已紅) | 1) buildSql: order is built from fixed literals (E5) should render direction and nulls placement: |
| M34 | 補 | 恆假 in 改為恆真(falseRaw = true) | 殺死 | 9 / 未跑(unit 已紅) | 1) buildSql: exact SQL and values per IR node (E4, node semantics table) should build select for [in-empty] (i |
| M35 | 補 | in / not in 對調 | 殺死 | 92 / 未跑(unit 已紅) | 1) buildSql: exact SQL and values per IR node (E4, node semantics table) should build select for [in] (in): |
| M36 | 補 | eqNode 布林主鍵誤為 cmp 節點 | 殺死 | 3 / 未跑(unit 已紅) | 1) eqNode: single-column equality IR for primary-key conditions should build cmp eq for string / number / Date |
| M37 | 補 | lowerFind 不呼叫 checkColumn 掛鉤 | 殺死 | 14 / 未跑(unit 已紅) | 1) lowerFind: opt.checkColumn hook (L7) should call the hook for every column key (not for $and/$or) and let i |
| M38 | 補 | maxParams 邊界差一(>= 取代 >) | 殺死 | 6 / 未跑(unit 已紅) | 1) lowerFind: bound-parameter counting and opt.maxParams (L6) should count 1 per cmp and 1 per in element, 0 p |
| M39 | 補 | verifySql 不檢查語句開頭 | 殺死 | 1 / 未跑(unit 已紅) | 1) verifySql: the statement must be the one derived from the IR (E2, E6) should reject a wrong head (table par |
| M40 | 外審(minimax) | save(autoInsert:false) 不再檢核資料鍵為識別字(checkData 第二參數恆 false,回到 HEAD 行為) | 殺死 | 0 / 18 | 1) write: save UPDATE path (autoInsert:false) uses bound parameters (W2) should reject whole batch and write n |
| M41 | 外審(opus) | 驗證後不複製綁定值(Date 實體與 IR 共用,驗證與送出之間可被改動) | 殺死 | 1 / 未跑(unit 已紅) | 1) buildSql: exact SQL and values per IR node (E4, node semantics table) should hand out a snapshot of the ver |
| M42 | 外審(opus F3) | quoteTable 改回 String.prototype.split(Symbol.split 汙染可改寫表名) | 殺死 | 1 / 未跑(unit 已紅) | 1) buildSql: no global prototype is touched, and polluted prototypes never change the SQL silently (E7, R2) sh |
| M43 | 外審(opus F5) | emitKnex 的 isScalar 改為 Number.isFinite(主鍵 ±Infinity 被擋) | 殺死 | 0 / 4 | 1) matrix: column type × operator × value against an independent SQL oracle (S1 S4 S12) column d: $in (1 and 2 |
| M44 | 外審(opus F6) | 移除 out() 對 knex 輸出開頭之逐字檢查(h0) | 殺死 | 1 / 未跑(unit 已紅) | 1) buildSql: no global prototype is touched, and polluted prototypes never change the SQL silently (E7, R2) sh |
| M45 | 外審(minimax T1) | checkPk 接受帶自有屬性之 Date(裝飾過之 Date) | 殺死 | 0 / 3 | 1) write: wrapper objects and decorated Dates are invalid pk values (W3) on a TIMESTAMPTZ pk table |
| M46 | 外審(minimax T1) | ownData 不排除主鍵欄(save 只帶主鍵時變成 UPDATE SET 主鍵) | 殺死 | 0 / 8 | 1) basic should get [{"n":1,"nInserted":0,"nModified":0,"ok":1},{"n":1,"nInserted":0,"nModified":1,"ok":1},{"n |
| M47 | 外審(sol F03) | emitKnex 把 IR 持有的 Date 原物件交給 knex(不給獨立副本): knex 讀屬性時就地改寫會同時改 IR 與 bindings | 殺死 | 1 / 未跑(unit 已紅) | 1) buildSql: exact SQL and values per IR node (E4, node semantics table) should reject, never send, a Date tha |
| M48 | 外審(sol F05) | verifySql 移除值純量防線(IR 與 bindings 持有同一非純量時只靠此防線) | 殺死 | 1 / 未跑(unit 已紅) | 1) verifySql: the statement must be the one derived from the IR (E2, E6) should reject a non-scalar value by t |
| M49 | 外審(sol F06) | returnList 比對: 回傳為 number 時字串輸入不做數值轉換(INTEGER 主鍵 '01' 等逐筆誤報未插入) | 殺死 | 0 / 1 | 1) insert returnList should get [1,0,1,0,1] for insert with returnList by INTEGER pk given as strings ('01', ' |
| M50 | 外審(sol F06) | returnList 比對: 回傳為 boolean 時字串輸入不做布林轉換 | 殺死 | 0 / 1 | 1) insert returnList should get [1,1,0] for insert with returnList by BOOLEAN pk given as strings ('t', '0', ' |

註(M45/M46):`checkPk`、`ownData` 是 `WOrmPostgresql()` 閉包內函式,unit 層構造不到(minimax 以自備 unit 副本施作同型變異而存活);本專案改在 api 層釘住(M45 由 `api-write-safety` W3 案、M46 由 `api-postgresql` 的 save 案殺死),不為此把閉包函式匯出。
註:①M14(IR 單項不展開,方案原預期「語意等價、不應轉紅」)在 IR 契約層(`unit-lowerfind`、`unit-sqlbuild` 精確 SQL)與公開 API 層之「精確 SQL 文字」斷言(`api-write-safety` 3 案)轉紅;**結果集層(`api-matrix` 命中集合、S1 對拍)未紅**——IR 正規形是契約的一部分(單項展開亦決定快取鍵同一性),故契約層轉紅屬刻意.②M01(拿掉 `verifySql`)由 `unit-sqlbuild` 的汙染測試(non-configurable 子行程、`distinct`/`only`/`returning` 等會改寫語句之名稱)與 `api-find` 汙染案殺死;由於已不做原型清除,一般(configurable)汙染亦直接測到 `verifySql`.③M12(`isScalar` 恆真)原本被後援層 `verifySql` 的純量檢查遮蔽而存活於 unit,收緊測試(要求訊息出自發射端 `at [emit]`)後才被殺——縱深各層須各自有測試.④M18(建句移到建立 `pg.Client` 之後)由 `api-find-whitelist` 的 S11 spy 案殺死.⑤不做之變異:方案 ⑯⑰⑱(`withCleanProto` 相關,主控 R2 裁示不採 `withCleanProto`)、㉔(`out()` 之表頭逐字比對:`verifySql` 另有同一表頭檢核,M39 已覆蓋該檢核).

## 盤點指令總表(可重跑;判準括號內為預期)

- `rg -n "mongo" src package.json toolg` (空)
- `rg -n "cvOrmFind\(" src` (恰 1)、`rg -n "cvFind\(" src/WOrmPostgresql.mjs` (2)
- `rg -n "buildSelect\(|buildDelete\(|lowerFindEq\(" src/WOrmPostgresql.mjs` (站點全集,R6:select 1、selectByPk 1、save 預讀 1、del 1、delAll 1;lowerFindEq 3)
- `rg -n "withCleanProto|process\.env" src` (空)
- `rg -n "client\.query\(" src/WOrmPostgresql.mjs` (程式碼恰 1 處,於 `pgRun`;其餘為註解;R18 單一接縫)
- `rg -n "\./lowerFind|eqNode|ir-snapshots|genIrSnapshots|unit-lowerfind|[ (\`]src/lowerFind" src test` (僅 `test/unit-irsemantics.test.mjs` 之 I5 守門碼自身一行;第 94 項①後 `lowerFind`/`lowerFindEq` 皆自 wsemi 引入)、`rg -n "from 'wsemi/src/lowerFind(Eq)?\.mjs'" src` (cvFind 1、WOrmPostgresql 1)
- `node test/tools/pollutionSweep.mjs --all --protos --symbols` (diff 0、leak 0;升版 knex 必跑)
- `node -e "console.log(require('./package.json').dependencies.knex)"` (確切版本字串 `3.3.0`,不含 `^`/`~`;`npm ls knex` 單一版本)
- `docker volume ls -q -f dangling=true | wc -l` 於全套測試前後 (不增)
- 第 153、161、162 項(R18):`rg -n "console\.|process\.(stdout|stderr|emitWarning)" src` (無程式碼,僅註解)、`rg -n "diag\(" src/WOrmPostgresql.mjs` (4 處)、`rg -n "outErr\(" src/WOrmPostgresql.mjs` (使用 2 處:`pgClient`、`pgWait`)、`rg -n "diag\.(err|mask)\(" src/WOrmPostgresql.mjs` (各 1 處程式碼,於 `outErr`)、`rg -n "from 'wsemi/src/getDiag(Secrets)?\.mjs'" src` (各 1)、`ls src/getDiag.mjs` (不存在)
- 逾時、快取世代、關閉之單一出口(R24、R4、R23;op1534):`rg -n "pgWait\(" src/WOrmPostgresql.mjs` (4)、`rg -n "\.destroy\(" src/WOrmPostgresql.mjs` (1)、`rg -n "let gen = cacheGen" src/WOrmPostgresql.mjs` (2)、`rg -n "await pgClose\(client, '" src/WOrmPostgresql.mjs` (8)、`rg -n "pgEnd\(" src/WOrmPostgresql.mjs` (2)、`rg -n "err: err\.message|res = err\.message" src/WOrmPostgresql.mjs` (空)
- 第 66 項(R17):`rg -n "chkOrmStr\(" src` (WOrmPostgresql 4、cvWrite 2)、`rg -n "chkOrmData\(" src` (恰 1)、`rg -n -i "isCleanStr|isWellFormed|toWellFormed|reLone" src` (空)、`rg -n "emitError\('save', copyForEvent|emitChange\('insert', copyForEvent" src/WOrmPostgresql.mjs` (皆 `copyForEvent(v)`,5 處)、`rg -n "needConn" src/WOrmPostgresql.mjs` (save、del 各 2 處)
