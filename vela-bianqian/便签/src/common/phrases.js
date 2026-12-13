// 便签高频词组表：拼音 -> 词组（字符串或数组）
// 格式参考 NEORUAA/Vela_input_method 官方 words-*.txt，人工精选便签/待办场景常用词。
// 与单字库 dic.js 配合：lookupCand 先出词组、再补单字，支持"打 ni 就出 你好/你们"。
// 想扩充：直接在下面加 'pinyin': '词组' 即可；想换官方全量词库，把 words-*.txt
// 的 words 字段合并覆盖本对象即可，页面代码无需改动。
export const phraseDict = {
  // —— 问候 / 礼貌 ——
  'nihao': '你好', 'nihaoma': '你好吗', 'nimen': '你们', 'women': '我们',
  'tamen': '他们', 'dajia': '大家', 'xiexie': '谢谢', 'xiexieni': '谢谢你',
  'duibuqi': '对不起', 'meiguanxi': '没关系', 'mafan': '麻烦', 'xinkule': '辛苦了',
  'zaoshanghao': '早上好', 'wanan': '晚安', 'zaijian': '再见', 'jiayou': '加油',
  'zhuyi': '注意', 'xiaoxin': '小心', 'baozhong': '保重', 'keyi': '可以',
  'hao': ['好', '好吧'], 'haoa': '好啊', 'xing': '行', 'buxing': '不行',
  'qing': '请', 'xiexiedajia': '谢谢大家',

  // —— 时间 ——
  'jintian': '今天', 'mingtian': '明天', 'houtian': '后天', 'zuotian': '昨天',
  'shangwu': '上午', 'xiawu': '下午', 'wanshang': '晚上', 'zaoshang': '早上',
  'zhongwu': '中午', 'banye': '半夜', 'zhoumo': '周末', 'xizhou': '下周',
  'xiazhou': '下下周', 'shangzhou': '上周', 'benyue': '本月', 'xiayue': '下月',
  'jinnian': '今年', 'mingnian': '明年', 'xianzai': '现在', 'yihou': '以后',
  'yiqian': '以前', 'gangcai': '刚才', 'yijing': '已经', 'hai': '还',
  'shijian': '时间', 'dian': '点', 'fenzhong': '分钟', 'xiaoshi': '小时',
  'jindian': '几点', 'shendeshihou': '什么时候', 'dengyixia': '等一下',

  // —— 待办 / 事务 ——
  'kaihui': '开会', 'huiyi': '会议', 'jiaozuoye': '交作业', 'zuoye': '作业',
  'dadianhua': '打电话', 'dianhua': '电话', 'huifu': '回复', 'xiaoxi': '消息',
  'qukuaidi': '取快递', 'kuaidi': '快递', 'jijian': '寄件', 'huanshu': '还书',
  'jiaofei': '缴费', 'zhangdan': '账单', 'tijian': '体检', 'kanyisheng': '看医生',
  'yiyuan': '医院', 'yaodian': '药店', 'maiyao': '买药', 'guahao': '挂号',
  'yuehui': '约会', 'shengri': '生日', 'jinianri': '纪念日', 'lishe': '礼盒',
  'maicai': '买菜', 'mainiunai': '买牛奶', 'niunai': '牛奶', 'shuiguo': '水果',
  'zuofan': '做饭', 'chifan': '吃饭', 'heshui': '喝水', 'xifu': '洗衣服',
  'dasaoweisheng': '打扫卫生', 'dasao': '打扫', 'daolaji': '倒垃圾',
  'xiuli': '修理', 'weixiu': '维修', 'qingxi': '清洗', 'gouwu': '购物',
  'xiadan': '下单', 'fukuan': '付款', 'tuikuan': '退款', 'yusuan': '预算',
  'jihua': '计划', 'anpai': '安排', 'renwu': '任务', 'jindu': '进度',
  'wancheng': '完成', 'jiejue': '解决', 'chuli': '处理', 'genjin': '跟进',
  'queren': '确认', 'jiancha': '检查', 'zhunbei': '准备', 'kaishi': '开始',
  'jieshu': '结束', 'tixing': '提醒', 'biewangji': '别忘了', 'jide': '记得',
  'zhongyao': '重要', 'jinji': '紧急', 'tuichi': '推迟', 'quxiao': '取消',

  // —— 工作 / 学习 ——
  'gongzuo': '工作', 'shangban': '上班', 'xiaban': '下班', 'jiaban': '加班',
  'xuexi': '学习', 'kanshu': '看书', 'xiezi': '写字', 'beishu': '背书',
  'fuxi': '复习', 'kaoshi': '考试', 'baogao': '报告', 'wenjian': '文件',
  'youjian': '邮件', 'fasong': '发送', 'xiugai': '修改', 'baocun': '保存',
  'wenti': '问题', 'xiangfa': '想法', 'jianyi': '建议', 'taolun': '讨论',
  'xiangmu': '项目', 'keh': '客户', 'hetong': '合同', 'huiyiyaodian': '会议要点',

  // —— 生活 / 情绪 ——
  'shenghuo': '生活', 'jiaren': '家人', 'pengyou': '朋友', 'haizi': '孩子',
  'fumu': '父母', 'ma': '妈妈', 'baba': '爸爸', 'laopo': '老婆', 'laogong': '老公',
  'xiuxi': '休息', 'shuijiao': '睡觉', 'qichuang': '起床', 'chumen': '出门',
  'huijia': '回家', 'duanlian': '锻炼', 'paobu': '跑步', 'yundong': '运动',
  'tingge': '听歌', 'kandianying': '看电影', 'lvyou': '旅游', 'chuxing': '出行',
  'xinqing': '心情', 'kaixin': '开心', 'leile': '累了', 'haolei': '好累',
  'buhao': '不好', 'nanguo': '难过', 'shengqi': '生气', 'fangxin': '放心',
  'xihuan': '喜欢', 'juede': '觉得', 'zhidao': '知道', 'xiangnian': '想念',
  'xiang': '想', 'yao': '要', 'meiyou': '没有', 'zhende': '真的',

  // —— 连接 / 常用短语 ——
  'yinwei': '因为', 'suoyi': '所以', 'danshi': '但是', 'ruguo': '如果',
  'yinggai': '应该', 'xuyao': '需要', 'keneng': '可能', 'dangran': '当然',
  'zhege': '这个', 'nage': ['哪个', '那个'], 'zheli': '这里', 'nali': ['哪里', '那里'],
  'shenme': '什么', 'zenme': '怎么', 'weishenme': '为什么', 'duoshao': '多少',
  'dongxi': '东西', 'difang': '地方', 'shiqing': '事情', 'shihou': '时候',
  'yixie': '一些', 'yidian': '一点', 'yixia': '一下', 'yiyang': '一样',
  'quanbu': '全部', 'suoyou': '所有', 'zuihou': '最后', 'shouxian': '首先',
  'ranhou': '然后', 'haiyou': '还有', 'bibi': '笔笔', 'beizhu': '备注',
  'wanchengle': '完成了', 'haole': '好了', 'keyile': '可以了', 'zhenhao': '真好',
  'gouwuche': '购物车', 'qingdan': '清单', 'daiban': '待办', 'bianqian': '便签',
  'neirong': '内容', 'mingcheng': '名称', 'youxianji': '优先级', 'jiezhi': '截止',
  'tongbu': '同步', 'baocunle': '保存了', 'shanchu': '删除', 'bianji': '编辑'
}

export default { phraseDict }
