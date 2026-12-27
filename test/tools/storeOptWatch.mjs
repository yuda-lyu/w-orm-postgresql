import net from 'net'
import pg from 'pg'
import { fakeOf } from './fakePg.mjs'


//watch, 供unit-storeopt於子行程使用(會改動驅動與net而不還原): 驅動之Client換為假類別, net之connect亦攔下, 皆只記錄而不連線
//回傳{ W, conns }: W(opt)建構一個實例, 其close()執行一次select, 令建構成功者連到所採用之目標; conns為各次W之紀錄(建構拋錯者亦佔一項), 沒有連線者為[]
export let watch = (WOrm) => {
    let conns = []
    net.Socket.prototype.connect = () => {
        conns.at(-1).push('socket')
        throw new Error('no connection in this test')
    }
    pg.Client = class extends fakeOf() {
        constructor(cfg) {
            super(cfg)
            conns.at(-1).push(cfg.connectionString)
        }
    }
    let W = (opt) => {
        conns.push([])
        let wo = WOrm(opt)
        return { close: () => wo.select() }
    }
    return { W, conns }
}
