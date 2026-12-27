//rePlain, 可逕接於連線字串之資料庫名稱(英數、底線、連字號)
let rePlain = /^[\w-]+$/


//reAddr, 連線位址之前段(scheme:, 與其後之//帳密、主機、埠)與路徑, 其後為參數、片段或結尾; 界線同驅動所用之WHATWG URL, 只分段而不解析各段之內容;
//開頭之換行與定位字元驅動不計; socket:者之路徑為socket所在之資料夾, 不屬之
let reAddr = /^([\t\n\r]*(?!socket:)[a-z][a-z\d+.-]*:(?:\/\/[^/?#]*|(?!\/\/)))(\/[^?#]*)?(?=[?#]|$)/i


//reAsIs, 驅動不由路徑取得資料庫名稱之連線位址: 以/開頭之socket資料夾、socket:, 與省略scheme而只有參數者
let reAsIs = /^\/|^[\t\n\r]*(?:\?|socket:)/i


/**
 * 檢核連線位址(R29): 須為驅動認得出主機之寫法, 且主機、埠之後不得帶有路徑(只有一個/者視同沒有)
 *
 * 認不出主機者(如h:5432, 驅動視h為scheme)驅動改連預設之主機; 路徑則被驅動當成資料庫名稱, 而資料庫名稱只由opt.db給. 兩者不論內容一律不收
 *
 * @param {String} url 輸入連線位址字串, 同opt.url
 * @returns {String|null} 回傳null(合格)或固定原因字串
 */
export let chkUrl = (url) => {
    if (reAsIs.test(url)) {
        return null
    }
    let addr = reAddr.exec(url)
    if (addr === null) {
        return 'must start with a scheme such as postgresql://'
    }
    return addr[2]?.length > 1 ? 'must not contain a database name, use opt.db' : null
}


/**
 * 由連線位址與資料庫名稱組出驅動(pg)之連線設定, 為本套件組出連線設定之唯一處(R29)
 *
 * 資料庫一律為db所給者, 依字面使用: 連線位址之各項(含參數)由驅動解析, 再由setDb設定資料庫名稱; 不可逕接於連線字串之名稱, 於其內以固定之x代之.
 * 不由路徑取得資料庫名稱之連線位址(reAsIs)原樣交給驅動
 *
 * @param {String} url 輸入連線位址字串, 須合於chkUrl
 * @param {String} db 輸入資料庫名稱字串, 同opt.db
 * @returns {Object} 回傳設定物件, connectionString為交給驅動建構Client之連線字串, setDb為函數, 輸入以該連線字串建構而尚未連線之Client, 設定其資料庫名稱後回傳同一Client
 */
let genPgConn = (url, db) => {
    let name = rePlain.test(db) ? db : 'x'
    let connectionString = url.replace(reAddr, (all, head) => `${head}/${name}`)
    let setDb = (client) => {
        client.connectionParameters.database = db
        client.database = db
        return client
    }
    return { connectionString, setDb }
}


export default genPgConn
