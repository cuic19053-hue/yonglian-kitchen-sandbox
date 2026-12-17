// 本地合成余量。原始改单只提供日期，班内时刻与工时均为试算值。
const cases = {
  school: {
    name: '学校改单 + 急单', start: '08:00', stock: 65, add: 20, eta: '08:15',
    rows: [
      ['DEMO-065','V2','10',20,65,4,9,'08:35',1],
      ['URG-020','V2','10',5,20,2,4,'08:12',3]
    ]
  },
  conflict: {
    name: '缺货反例', start: '08:00', stock: 60, add: 0, eta: '08:15',
    rows: [
      ['A','V2','10',2,60,4,9,'08:18',3],
      ['B','V2','10',1,30,3,8,'08:04',1],
      ['C','V2','10',1,30,3,8,'08:10',1]
    ]
  },
  extra: {
    name: '三单变体', start: '09:00', stock: 39, add: 36, eta: '09:22',
    rows: [
      ['C31','V2','10',9,36,3,6,'09:36',2],
      ['C32','V3','20',0,14,0,4,'09:09',1],
      ['C33','V2','10',8,25,2,5,'09:18',3]
    ]
  }
};
if (typeof module !== 'undefined') module.exports = cases;
if (typeof window!=='undefined') window.YLExamples=cases;
