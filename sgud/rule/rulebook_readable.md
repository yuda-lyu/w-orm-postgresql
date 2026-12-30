# 規則帳本:讀取即拋錯(不可讀)之輸入與主鍵給了而無效

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## R19 讀取即拋錯之輸入依原失敗通道拒絕(wsemi `chkReadable`);主鍵給了而無效之處置(第 557 項;S31–S43〔S38–S43 為對齊輪〕;共同規則一至四 `<主控>\dnow\20261120043625\common-rules.md`;wsemi R-READABLE-01、dspec〈輸入參數之檢測機制〉K2、K3、V17、V19、V20、§11)

- **規則**:
  1. **探針單一擁有者 = wsemi `chkReadable`**(`import chkReadable from 'wsemi/src/chkReadable.mjs'`,`WOrmPostgresql.mjs`、`cvFind.mjs`、`chkStoreOpt.mjs` 各 1 次);本套件無本地探針.判斷函數(`isestr`、`isbol`、`iseobj`、`isearr`)對讀取即拋錯之值(已撤銷之 Proxy、`Symbol.toStringTag` 拋錯、陷阱拋錯、陣列 `length` 或 `[0]` 拋錯)一律回 false 而不拋錯;呼叫端給的值於判斷函數回 false **之後**才以 `chkReadable` 分辨「不可讀」與「可讀而型別不符」(有效輸入不多讀,S37).
  2. **不可讀者走原失敗通道**(S32):寫入入口(insert、insertBulk、save、del、createTable)與 selectByPk 為 `rejectIn`(error 事件恰一次、`data` 為 `null`〔S34〕,再 reject,不連線、不寫入、不重設快取),建構為同步 throw;訊息固定詞彙 `invalid <名稱>: must be a readable value`,名稱:`data`、`sample`(createTable 之樣本)、`option`、`option.returnList`、`pk`(selectByPk 之主鍵、createTable 之 `pk` 引數)、`cl`(createTable 之表名引數)、`order`、`opt`、`opt.url|db|cl|pk|useCache`.可讀而型別不符者照既有(S33).
  3. **選項容器本身不可讀**(`option`／`opt` 為已撤銷之 Proxy 等,讀其成員即拋錯):名稱用容器名(`invalid option`、`invalid opt`),`getOpt`／`getOptVal` 於 catch 內以 `chkReadable(容器)` 區辨;成員為拋錯之存取器而容器可讀者(chkReadable 不呼叫存取器)轉**固定詞彙 `invalid option.<鍵>`／`invalid opt.<鍵>`**(第 557 項對齊輪改:原維持原錯誤文字;依規則四.2 之 07:0x 更正,本套件拒絕呼叫端輸入時訊息一律固定詞彙,不轉出呼叫端物件拋出之文字),insert/save 之該讀取在 `rejectIn` 通道內(error 事件恰一次、`data` 為 `null`;原 `get(option, …)` 在 try 外,option 為已撤銷 Proxy 時 reject 而無 error 事件).`rejectIn` 之 err 恆為 `ownErr`(固定詞彙),不再經 `diag.err`.
  4. **資料容器之探針** `isUnreadableData(data)`(`iseobj`、`isearr` 皆回 false 之後):`chkReadable(data, { elements: 'first' })`(標籤、陣列長度與 `[0]`),標籤為 `[object Object]` 才另加 `{ ownKeys: true }`(型別陣列、Buffer 不列舉全部索引),長度為 1 之陣列另於 try 自讀 `[0]`(存取器);**整個探針包在 try,探針自身之拋錯(有狀態之 `Symbol.toStringTag` 存取器於第 n 次讀取才拋)視為不可讀**.`order` 同形:`isUnreadableOrder`(`cvFind.mjs`,於檢核失敗後探,包 try),不可讀為 `invalid order: must be a readable value`;`order` 之判斷函數自第 789 項起為 wsemi `isPlainObj`(只看原型,不讀標籤;R3).
  5. **複製階段之巢狀不可讀值**(資料內之 `id` 屬性、列之成員、陣列其後之元素、欄位值為已撤銷 Proxy 或拋錯之存取器,及原型為 `null` 之 Date、過深之巢狀、不能讀取之位元組值〔內容已轉移,或緩衝區縮小至容不下〕):`cloneInput`(`copyRows` 之單一擁有者,4 個寫入入口)轉**固定詞彙 `invalid data: must be a readable value`**(第 557 項對齊輪改:原維持 `cloneDeep` 拋出之原訊息;共同規則四.3 之 07:0x 更正),走原通道(整批 reject、error 事件恰一次、`data` 為 `null`)、不補值;複製處之 catch 不分辨頂層與巢狀、不分辨拋出原因;複製之後讀取者不擴大(S39).`find` 之不可讀由 wsemi `cvOrmFind` 擁有,已為 `invalid find: an exception was thrown while reading the condition at [find]`(固定詞彙、不含原例外文字、error 事件恰一次、不連線),**核實不改**(措辭沿用 wsemi,與 `must be a readable value` 不同).
  6. **主鍵(規則一之本套件形態)**:本套件無 `autoGenPk`(主鍵從不補值),故不存在「給了而非字串被靜默換成新主鍵」;未帶與給了而無效者本就一律拒絕(R5、R10、R17,`idReasonOf`):`undefined`／鍵不存在 `primary key is missing`、`''` `string is empty`、`null`、包裝物件、物件、陣列、Symbol、BigInt、NaN、無效 Date、函數、Map、Buffer 皆 `unsupported primary key value`.**偏離共同規則一(不改)**:PostgreSQL 主鍵欄位型別化(INTEGER、FLOAT8、BOOLEAN、TIMESTAMPTZ),number(非 NaN)、boolean、真 Date 為有效主鍵值並原樣為綁定參數(布林於 WHERE 為 `IS TRUE|IS FALSE` 字面值,R6 bool 節點),README、R5、W3 與 `api-matrix` 皆如此;其餘「給了而非字串」者之訊息為既有 `unsupported primary key value`(不為 `not a string`).改為「非字串一律拒絕」須主控裁示(破壞性:型別化主鍵全廢).
- **站點全集**(判準:凡以 wsemi 判斷函數判定「呼叫端給的值」者;盤點:`rg -n "\b(iseobj|isearr|isestr|isbol|isnum|isarr|isstr|isint)\(" src`;行號為 2026-11-20 寫入時):

  | # | 站點 | 值之來源 | 判準 | 測試 |
  |---|---|---|---|---|
  | 1 | 建構 `getOptVal`(`:98`)+ `chkOptReadable`(`:113`) | opt 容器 | **已套**(容器不可讀 `invalid opt`;成員存取器 `invalid opt.<名>`,第 557 項對齊輪) | `unit-readable-probe` 〈constructor〉;`unit-readable-align` A1、A2 |
  | 2 | 建構 `url`、`db`、`cl`、`useCache`、`pkName`(`:116`、`:126`、`:136`、`:146`、`:154`) | opt 成員 | **已套**(`invalid opt.<名>`;可讀而型別不符者,`useCache`、`pkName` 用預設,`url`、`db`、`cl` 依 R29 拒絕) | 同上(5 成員 × 2 不可讀夾具;型別不符 × 5 成員) |
  | 3 | `idReasonOf` 之 `isnum(pkv)`(`:177`) | `typeof pkv === 'number'` 已確認之原始值 | 不適用(內部) | — |
  | 4 | `getValueType` 之 `isstr/isnum/isint/isbol`(`:315-322`) | createTable 樣本之**成員值**,只作型別推定,不讀成員 | 不適用(邊界:不可讀成員得 JSONB 欄,測試釘住) | `unit-readable-probe` 〈boundary: a sample member〉 |
  | 5 | `genSqlForCreateTable` 之 `iseobj(obj)`(`:347`) | createTable 已檢核之 obj | 不適用(重複檢核之縱深) | — |
  | 6 | `getErrMsg` 之 `isestr(m)`(`:408`) | 錯誤物件之 message(內部) | 不適用 | — |
  | 7 | `getOpt`(`:489`)、`getOptBol`(`:503`) | option 容器、`option.returnList`、`option.autoInsert` | **已套**(容器 `invalid option`;成員存取器 `invalid option.<鍵>`,對齊 A1、A2) | `unit-readable-probe` 〈option〉;`unit-readable-align` A1、A2;`api-write-safety` 〈R19〉 |
  | 8 | `isUnreadableData`(`:490-495`) | 見規則 4 | **已套** | 同上 |
  | 9 | createTable 之 `cl`、`pk`、樣本(`:797-825`)與其 catch(`:831`) | 呼叫端 | **已套**(`invalid cl|pk|sample`;非本套件錯誤〔樣本之成員存取器、`obj[0]`、字串化〕一律 `invalid sample`,S41) | `unit-readable-probe` 〈createTable〉;`unit-readable-align` A2;`unit-diagerr` F6 |
  | 10 | select/selectByPk 之 `isarr(cache)`、`isarr(res)`、`isarr(rows)`、`iseobj(v)`(`:908`、`:964`、`:1032`、`:1079`、`:1092`) | 快取與驅動回傳之列(內部) | 不適用 | — |
  | 11 | selectByPk 之 `checkPk(pk)` + 探針(`:1018`) | 呼叫端 pk | **已套**(`invalid pk`;可讀而無效回 null) | 同上;`api-write-safety` 〈R19〉 |
  | 12 | insert(`:1167`、`:1172-1177`)、insertBulk(`:1317-1321`)、save(`:1459-1463`、option `:1488`)、del(`:1912-1916`) 之入口 | 呼叫端 data、option | **已套** | 同上 |
  | 13 | `isarr(data)`(`:1204`、`:1345`、`:1494`、`:1937`) | `cloneDeep` 後之複本 | 不適用(已檢核) | — |
  | 14 | `iseobj(_v)`(`:1603`)、`isearr(rows)`(`:1701`) | 驅動回傳之列 | 不適用 | — |
  | 15 | select/delAll 之 find(`cvFind` → wsemi `cvOrmFind`) | 呼叫端條件 | 已拒絕,**核實不改**(規則 5) | `unit-readable-probe` 〈select and delAll〉 |
  | 16 | select 之 order(`cvFind.mjs` `cvOrder` + `isUnreadableOrder`) | 呼叫端 order | **已套** | 同上 |
  | 17 | `cloneInput`(`:545`)+ insert(`:1236`)、insertBulk(`:1374`)、save(`:1509`)、del(`:1959`)之複製(第 557 項對齊輪,A3;2026-12-29 起只複製一次,檢核直接走訪待寫入之複本,R32) | 呼叫端 data 之巢狀值 | **已套**(`invalid data`,`rejectIn`;不分辨拋出原因) | `unit-readable-align` A3(16 形狀 × 4 入口);`unit-diagerr` F5;`unit-pk-given` 〈an id inside the data…〉;`api-write-safety` 〈S5〉〈R19〉 |

- **盤點指令**(可重跑;判準括號內為預期):
  - `rg -n "chkReadable\(" src` (`WOrmPostgresql.mjs` 9 處程式碼、`cvFind.mjs` 2 處、`chkStoreOpt.mjs` 1 處〔R29〕;`unit-readable-probe` 〈site inventory〉鎖定);`rg -n "^import chkReadable" src` (各 1)
  - `rg -n "probeReadable|assertReadable" src` (空)
  - `rg -n "return rejectIn\(" src/WOrmPostgresql.mjs` (11:insert 3〔option、data、複製〕、insertBulk 2、save 3、del 2、selectByPk 1)
  - `rg -n "copyRows\(|cloneData\(|data = cloneInput\(|cloneDeep\(" src/WOrmPostgresql.mjs` (`return copyRows(data)` 1〔cloneInput 本體〕、`cloneData(` 為快取之存與取 2、`data = cloneInput(data)` 4;`cloneDeep(` 於程式碼只有 `emitChange` 之 `cloneDeep(res)` 1,註解不計)
- **測試與指令**:
  - `npx mocha --no-parallel test/unit-pk-given.test.mjs test/unit-readable-probe.test.mjs test/unit-diaglog.test.mjs --timeout 180000`(不需 docker,假驅動 `test/tools/fakePg.mjs` + `test/tools/readableInputs.mjs`;`Fake.calls` 為空陣列即未連線、資料庫不變).`unit-pk-given`:主鍵未帶/給了而無效/型別化主鍵/無效主鍵之 selectByPk/資料內不可讀 id(S31、S35、S36;對 HEAD 之 src 亦綠:本套件於規則一原已合規,為釘住用);`unit-readable-probe`:S32–S37;`unit-readable-align`(第 557 項對齊輪):A1~A6 逐代號之釘住(S38–S42),含對照組(`npx mocha --no-parallel test/unit-readable-align.test.mjs --timeout 180000`).
  - `npx mocha --no-parallel test/api-write-safety.test.mjs --timeout 180000 -g R19`(需 docker,容器 `worm-test-postgresql-write`):真資料表之不變、INTEGER 主鍵原樣寫入.
- **驗證(第 557 項,2026-11-20)**:修前紅(新測試跑於 HEAD 之 `src`,`git archive HEAD src`):`unit-readable-probe` 紅 58 案/113〔建構 11、資料容器 22、option 7、createTable 10、find/order 3、selectByPk 2、盤點 3〕,`unit-pk-given` 0 紅/121(規則一於本套件原已合規,為釘住用),`api-write-safety` 〈R19〉2/4 紅;變異 36 個(`tmp/oro557e/mut.mjs`:規則一 9、規則二 27)35 殺死、1 等價存活(E22:`isUnreadableData` 之 `chkReadable(data, { elements: 'first' })` 與其後 try 內之 `length`、`[0]` 自讀為縱深重複);複審(sonnet 子代理,唯讀):1 條屬實已修(有狀態標籤存取器於探針內才拋)、2 條措辭/文字(find 措辭沿用 wsemi;布林 `IS TRUE` 為既有)已於本節載明.
- **驗證(第 557 項對齊輪 oro557e2,2026-11-20)**:同一探針(`probe.mjs`,329 格:A1~A6 × 入口 × 輸入)對「修前 = 對齊輪開始時之工作樹快照」與修後各跑一次,83 格不同、246 格逐字相同(A1 15、A4 20、A5 12、A6 168 全部不變 = 已合;A2 19 格〔建構 10、option 4、createTable 樣本 5〕、A3 64 格改變);修前紅(快照 `src` 搭現行測試):114 案紅〔`unit-readable-align` 84/144、`unit-readable-probe` 6、`unit-pk-given` 12、`unit-diagerr` 5、`unit-diaglog` 2、`api-write-safety` 5〕;變異 67 項(既有 36 + 對齊輪新增)65 殺死〔E23 僅靜態盤點案可殺〕、2 等價存活(E22、E11b);全套 `npm test` 4218 passing / 610 pending / 0 failing;複審(sonnet,唯讀)屬實 3 條已修(第 2 份檢核複本、`order` symbol 鍵與 `getPrototypeOf` 一次性拋錯、createTable 樣本字串化誤判),2 條待裁示/條款允許已載(已知限制 6、7;A3 範圍之 `Error.message`).證據與報告在 `<主控>\dnow\20261120043625\agent-out\oro557e2-修正報告.md`.
- **已知限制與偏離**:
  1. 規則 6:型別化主鍵之偏離(主控已裁維持,07:0x).
  2. `find` 不可讀之訊息為 wsemi 之固定詞彙(`invalid find: an exception was thrown while reading the condition at [find]`),不是 `must be a readable value`.
  3. (第 557 項對齊輪已解除:`createTable` 之樣本成員為拋錯之存取器者現為 `invalid sample`,error 事件 `data` 為 `null`;S41.)僅剩:`createTable` 讀取**可讀而型別不符**之樣本(如 `5`)時,error 事件 `data` 為呼叫端給的值(可讀,既有契約,S40).
  4. 複製之後不執行原型上之存取器(R32);`Error` 值之 `message` 等讀取原物件而拋者不在 A3 範圍:本套件只讀自有可列舉屬性,原型上之 `id` 視為缺主鍵(`invalid id: primary key is missing`,`data` 為複本);其餘讀取複本之外來錯誤屬各庫既有之診斷出口(dspec V20 ⑥ 不保證),不擴大(主控 07:5x 裁,依 oro557a2;S39).
  5. `chkReadable` 之 `ownKeys` 只對標籤為 `[object Object]` 者給(wsemi 批 10 修正型別陣列、Buffer 之全索引列舉前之繞過;`isUnreadableData`、`isUnreadableOrder`).
  6. 只於**第 1 次讀取**才拋錯之頂層 `data`(如 `get`／`ownKeys` 陷阱第 1 次拋、之後正常之 Proxy):判斷函數(已吞下拋錯)先讀,探針再讀時已不拋,故判為「可讀而型別不符」而回空結果、無 error 事件;屬規則二.1「探針置於判斷函數回 false 之後」之固有限制(輸入為非確定性,有狀態之 `Symbol.toStringTag` 則因探針整個包 try 且逐次讀取皆測,S37,不在此限)(複審 sonnet 實測).第 789 項起 `order` 亦同:判斷函數 wsemi `isPlainObj` 吞下 `getPrototypeOf` 陷阱之第 1 次拋錯,其後之探針已不拋,故為 `invalid order: order must be a plain object at [order]`(仍走原通道、不含拋出者之文字;S43 之該形態改此,`unit-readable-align` 改斷言);`get` 陷阱拋錯而原型、鍵與描述子可讀之 `order` 為可讀(本套件不呼叫 `get`),接受.
  7. `createTable` 讀取可讀而無效之引數(如 `cl` 不合)而拒絕時,error 事件之 `data` 為呼叫端之 `arr`,其巢狀成員若為不可讀值(`{ a: revoked }`,只作 JSONB 型別推定而不讀)亦隨之交給訂閱函數;與 A4「不把不可讀之值交給訂閱函數」之字面有落差,待主控裁示(見 state.md 第 557 項待裁示 3).
  4. `option.autoInsert` 之值不經判斷函數、不探針,只與 `false` 比對(op1534,R25 S63;不可讀之值亦為預設 `true`);`opt.logDetail`、`opt.funLog` 由 wsemi `getDiag` 讀取(只收 `true`/函數,其餘忽略),本套件不探.
  5. `createTable` 樣本之成員值僅作型別推定(不可讀成員得 JSONB 欄,不拒絕).
