/* Claude を使わない簡易版：抱負の言葉から種類を見つけて、手持ちのひな形で画面を組む。
   質問（分野ごとに2〜3問）はClaudeに頼む時にも使う。 */
var Local = (function (C) {
  'use strict';
  if (!C) C = require('./core.js');

  var KINDS = [
    ['quit', /やめ|止め|辞め|禁煙|禁酒|断酒|減ら(す|し)|控え|しない|タバコ|たばこ|煙草|お菓子を食べ過ぎ|課金|夜更かし|スマホ(時間|依存)/],
    ['save', /貯金|貯め|ためる|貯蓄|節約|積立|積み立て|万円|お金|家計/],
    ['english', /英語|英会話|TOEIC|トイック|英検|単語|韓国語|中国語|フランス語|スペイン語|ドイツ語|語学/i],
    ['read', /読書|本を|冊/],
    ['collect', /映画|カフェ|美術館|ライブ|旅行|百名山|温泉|店を|作品/],
    ['study', /資格|勉強|試験|合格|受験|プログラミング|簿記|学ぶ|検定|開発|アプリを/],
    ['sleep', /早起き|早寝|睡眠|朝活|起きる|寝る/],
    ['weight', /痩せ|やせ|ダイエット|体重|減量|キロ減|kg|㎏/i],
    ['move', /運動|筋トレ|ジム|走|ラン|マラソン|ウォーキング|歩|ヨガ|ストレッチ|腹筋|腕立て|スクワット|水泳|体力/],
    ['cook', /料理|自炊|弁当|作り置き|レシピ/],
    ['tidy', /片づけ|片付け|掃除|断捨離|整理|物を捨て/],
    ['people', /家族|おばあ|おじい|ばあちゃん|じいちゃん|会いに|親|母|父|祖母|祖父|友だち|友達|連絡|電話|子ども|夫|妻|恋人|人と会/],
    ['make', /絵|イラスト|ギター|ピアノ|歌|作曲|小説|写真|動画|ブログ|書く|描|練習|楽器|創作/],
    ['diary', /日記|感謝|振り返/]
  ];
  function kindOf(w) {
    w = String(w);
    for (var i = 0; i < KINDS.length; i++) if (KINDS[i][1].test(w)) return KINDS[i][0];
    return 'other';
  }
  var WHEN = { q: 'いつまでに？', choices: ['3月末まで', '6月末まで', '年末まで', '決めていない'] };
  var MIN = { q: '1日にどれくらい使えそう？', choices: ['5分', '15分', '30分', '1時間'] };
  var Q = {
    quit: [{ q: 'どんな時にやりたくなる？', choices: ['疲れた時', 'ひまな時', '食後', '人といる時'] }, { q: '完全にやめる？減らす？', choices: ['完全にやめる', '少しずつ減らす'] }, { q: '1日にいくらくらい使っている？', choices: ['お金はかからない', '300円', '600円', '1000円'] }],
    save: [{ q: '目標はいくら？', choices: ['10万円', '30万円', '50万円', '100万円'] }, WHEN, { q: 'どうやってためる？', choices: ['毎月決まった額', '使う分を減らす', '余った分をためる'] }],
    english: [{ q: '何のため？', choices: ['旅行', '仕事', '試験', '趣味'] }, { q: '今どれくらい？', choices: ['ほぼゼロから', '中学レベル', '日常会話くらい'] }, MIN],
    read: [{ q: '1年で何冊？', choices: ['12冊', '24冊', '50冊'] }, { q: 'いつ読む？', choices: ['寝る前', '通勤中', '朝', '休みの日'] }],
    collect: [{ q: '1年でいくつ？', choices: ['12', '30', '50', '100'] }, { q: '記録したいのは？', choices: ['感想', '星の評価だけ', '次に行きたい候補'] }],
    study: [{ q: 'ゴールは？', choices: ['試験に合格', '作品を作る', '仕事で使う', '基礎を身につける'] }, WHEN, MIN],
    sleep: [{ q: '何時に起きたい？', choices: ['5時', '6時', '7時'] }, { q: '起きて何をしたい？', choices: ['ゆっくり朝食', '勉強', '運動', 'まだ決めていない'] }],
    weight: [{ q: '何から変えたい？', choices: ['運動', '食事の内容', '間食', '生活リズム'] }, { q: '1週間に何日ならできそう？', choices: ['2日', '3日', '5日', '毎日'] }],
    move: [{ q: '何をしたい？', choices: ['筋トレ', '走る', '歩く', 'ストレッチ'] }, { q: '1週間に何日？', choices: ['2日', '3日', '5日', '毎日'] }, { q: '今の運動量は？', choices: ['ほとんどなし', 'たまに', 'よくする'] }],
    cook: [{ q: '1週間に何回？', choices: ['2回', '3回', '5回', '毎日'] }, { q: '困っているのは？', choices: ['献立が浮かばない', '時間がない', '後片づけ', '腕前'] }],
    tidy: [{ q: 'いちばん気になる場所は？', choices: ['クローゼット', '机まわり', '台所', '家全体'] }, MIN],
    people: [{ q: '誰と？', choices: ['家族', '友だち', '離れて住む人'] }, { q: 'どれくらいの間隔で？', choices: ['毎日', '週1回', '月1回'] }],
    make: [{ q: 'ゴールは？', choices: ['1つ完成させる', '人に見せる', '楽しく続ける'] }, MIN],
    diary: [{ q: 'いつ書く？', choices: ['朝', '寝る前', '週末'] }, { q: '何を書きたい？', choices: ['感謝', 'できたこと', '気持ちの整理'] }],
    other: [{ q: '年末にどうなっていたら成功？', choices: [] }, { q: 'どれくらいの頻度でできそう？', choices: ['毎日', '週に数回', '月に数回'] }, WHEN]
  };
  function questions(wish) { return Q[kindOf(wish)]; }

  function build(wish, answers, today) {
    var k = kindOf(wish), all = answers.map(function (a) { return a.a; }).join(' '), w = C.half(String(wish));
    var y = Number(today.slice(0, 4)) + (today.slice(5, 7) === '12' ? 1 : 0), yearEnd = y + '-12-31', deadline = '';
    if (/3月末/.test(all)) deadline = y + '-03-31'; else if (/6月末/.test(all)) deadline = y + '-06-30'; else if (/年末|年内|今年/.test(all + w)) deadline = yearEnd;
    function find(re, src, def) { var m = re.exec(C.half(src)); return m ? C.num(m[0]) || def : def; }
    var mins = /1時間/.test(all) ? 60 : find(/\d+(?=分)/, all, find(/\d+(?=分)/, w, 15));
    var week = /毎日/.test(all + w) ? 7 : find(/\d(?=日|回)/, all, find(/\d(?=[日回])/, (/週に?\d[日回]/.exec(w) || [''])[0], 3));
    week = Math.min(7, Math.max(1, week));
    var tip = 'Claudeを使わずに組んだ簡単な画面です。右上のメニューの「Claudeに直してもらう」で、中身をこの抱負に合わせられます。';
    var body = '体調が気になる時は休み、心配なことがあれば医師に相談してください。';
    var s = { title: C.str(wish, 24), deadline: deadline, parts: [] }, n, m;
    function p(id, type, title, cfg, wd) { s.parts.push({ id: id, type: type, title: title, cfg: cfg, w: wd || 'full' }); }
    switch (k) {
      case 'quit':
        m = /(.{1,12}?)を?(やめ|止め|辞め|減ら|控え)/.exec(w); n = m ? m[1].replace(/^.*[、。\s]/, '') : /禁煙/.test(w) ? 'たばこ' : /禁酒|断酒/.test(w) ? 'お酒' : '';
        s.emoji = '🌱'; s.color = 'matcha'; s.message = 'やめるのは、1日ずつで十分です。'; s.first = '目に入る場所から1つ遠ざける';
        p('since', 'quit', 'やめてからの日数', { thing: n, since: today, save: /お金はかからない/.test(all) ? 0 : find(/\d+(?=円)/, all, 0) });
        p('help', 'rescue', 'したくなったら押す', { actions: ['水をコップ1杯飲む', '外の空気を吸う', '歯をみがく', '5分だけ散歩する', '誰かに一言送る', '好きな曲を1曲聴く'], reason: C.str(wish, 60) });
        p('memo', 'journal', '今日のきっかけ', { prompts: ['したくなったのはどんな時？', 'どうやって乗り切った？', '明日ひとつ変えるなら？'] });
        s.small = ['半日だけやめてみる', '回数を1回だけ減らす']; break;
      case 'save':
        n = find(/[\d,.]+(億|万|千)?\d*千?(?=円)/, w, find(/[\d,.]+(億|万|千)?(?=円)/, all, 300000));
        s.emoji = '🏦'; s.color = 'yamabuki'; s.message = '少しずつでも、足した分だけ近づきます。'; s.first = '今ある分をメーターに入れる'; s.deadline = deadline = deadline || yearEnd;
        p('saved', 'meter', '積み立てメーター', { goal: n, unit: '円', quick: [500, 1000, 5000, 10000] });
        p('wallet', 'budget', '今月使える残り', { limit: 30000, cats: ['食費', '遊び', '日用品', 'その他'] });
        p('calc', 'calc', '間に合うか計算', { inputs: [{ key: 'monthly', label: '毎月ためる額', unit: '円', def: Math.max(1000, Math.ceil(n / 12 / 1000) * 1000) }], outputs: [{ label: '目標まであと', expr: 'max(0, ' + n + ' - saved)', unit: '円' }, { label: 'かかる月数', expr: 'ceil(max(0, ' + n + ' - saved) / monthly)', unit: 'か月' }] });
        s.small = ['今週は500円だけ', '小銭だけためる']; break;
      case 'english':
        s.emoji = '🗣️'; s.color = 'ai'; s.message = '毎日すこし触れるのが、いちばんの近道です。'; s.first = 'カードを3枚だけめくる';
        p('words', 'cards', '覚えるカード', /英/.test(w) || /TOEIC|トイック/i.test(w) ? { daily: 10, feeds: 'days', cards: [['Could you help me?', '手伝ってもらえますか？'], ['I am looking for ...', '〜を探しています'], ['How long does it take?', 'どれくらい時間がかかりますか？'], ['It depends.', '場合によります'], ['That makes sense.', 'なるほど'], ['I would like to ...', '〜したいのですが'], ['What do you recommend?', 'おすすめは何ですか？'], ['Let me check.', '確認させてください'], ['I am not sure.', 'よくわかりません'], ['Could you say that again?', 'もう一度言ってもらえますか？']].map(function (c) { return { f: c[0], b: c[1] }; }) } : { daily: 5, feeds: 'days', cards: [{ f: 'ここに覚えたい言葉を足す', b: '下の「カードを足す」から' }] });
        p('talk', 'timer', '声に出す時間', { minutes: mins, what: '音読かひとり言', feeds: 'days' }, 'half');
        p('days', 'calendar', '続いた日', { week: 5, label: '触れた' });
        s.small = ['カードを3枚だけ', '1文だけ声に出す']; break;
      case 'read':
        n = find(/\d+(?=冊)/, w, find(/\d+(?=冊)/, all, 12)); s.emoji = '📚'; s.color = 'fuji'; s.message = '開いた日は、もう読書した日です。'; s.first = '読みたい本を1冊、手に取れる場所に置く'; s.deadline = deadline || yearEnd;
        p('books', 'collection', '読んだ本', { goal: n, unit: '冊', what: '本の題名' });
        p('time', 'timer', '読む時間', { minutes: 15, what: '読書' }, 'half'); p('pages', 'counter', '今日のページ', { goal: 10, per: 'day', unit: 'ページ', step: 5 }, 'half');
        p('quote', 'journal', '残したい言葉', { prompts: ['心に残った一文は？', '誰にすすめたい？', '次に読みたい本は？'] });
        s.small = ['1日1ページ', '本を開くだけ']; break;
      case 'collect':
        n = find(/\d+/, w, find(/\d+/, all, 12)); s.emoji = '🎬'; s.color = 'sakura'; s.message = '集めた数だけ、思い出が増えます。'; s.first = '最初の1つを決める'; s.deadline = deadline || yearEnd;
        p('list', 'collection', '集めたもの', { goal: n, unit: /映画/.test(w) ? '本' : /店|カフェ/.test(w) ? '軒' : '個', what: /映画/.test(w) ? '映画の題名' : '名前' });
        p('next', 'checklist', '次の候補', { items: ['気になっているものを1つ書く'], repeat: 'none' });
        p('memo', 'journal', 'ひとこと感想', { prompts: ['いちばん良かった場面は？', '誰と一緒だった？', '次はどんなものがいい？'] });
        s.small = ['今月は1つだけ']; break;
      case 'study':
        s.emoji = '🎓'; s.color = 'ai'; s.message = '決めた時間に座れたら、半分できています。'; s.first = '教材を開いて目次だけ読む';
        p('focus', 'timer', '集中する時間', { minutes: mins, what: '勉強', feeds: 'days' });
        p('road', 'roadmap', 'ゴールまでの道のり', { steps: steps(['教材を決める', '全体をひと通り終える', '苦手を3つにしぼる', '仕上げの練習'], today, deadline || yearEnd) });
        p('days', 'calendar', '続いた日', { week: 5, label: 'やった' });
        p('score', 'log', '点数や進み', { unit: '点', better: 'up' });
        s.small = [Math.max(3, Math.round(mins / 3)) + '分だけ', '教材を開くだけ']; break;
      case 'sleep':
        n = find(/\d+(?=時)/, w, find(/\d+(?=時)/, all, 6)); s.emoji = '🌅'; s.color = 'sora'; s.message = '朝は、前の晩から始まっています。'; s.first = '今夜の寝る時刻を決める';
        p('wake', 'log', '起きた時刻', { unit: '時:分', target: Math.min(12, n), better: 'none' });
        p('night', 'checklist', '寝る前の3つ', { repeat: 'day', items: ['スマホを枕元から離す', '明日の服を出す', '部屋の明かりを落とす'] });
        p('calc', 'calc', '何時に寝ればいい？', { inputs: [{ key: 'wake', label: '起きる時刻', unit: '時', def: n }, { key: 'len', label: '眠りたい時間', unit: '時間', def: 7 }], outputs: [{ label: '布団に入る時刻', expr: '(wake + 24 - len - 0.25) % 24', unit: '時:分' }] });
        p('days', 'calendar', '起きられた朝', { week: 5, label: '起きた' });
        s.small = ['今より15分だけ早く', '休みの日はそのまま']; break;
      case 'weight':
        s.emoji = '⚖️'; s.color = 'matcha'; s.message = '数字より、続いた日を大事に。'; s.first = '今日の10分散歩';
        p('walk', 'timer', '体を動かす', { minutes: 10, what: '散歩やストレッチ', feeds: 'days' });
        p('habit', 'checklist', '毎日の小さな工夫', { repeat: 'day', items: ['野菜を1皿食べる', '水やお茶を選ぶ', 'ゆっくりよくかむ'] });
        p('scale', 'log', '体重の記録', { unit: 'kg', better: 'none' }); p('days', 'calendar', 'できた日', { week: week });
        p('care', 'note', '無理をしないために', { lines: ['食事を抜かない。急がない。', body] });
        s.small = ['5分だけ歩く', '野菜を1口足す']; break;
      case 'move':
        s.emoji = '🏃'; s.color = 'shu'; s.message = '始めの2分ができたら、今日は合格です。'; s.first = '運動する服を出しておく';
        p('menu', 'schedule', '曜日メニュー', { feeds: 'days', days: plan(week, /走|ラン/.test(w + all) ? ['ゆっくり走る', '歩く', '少し長めに走る'] : /歩|ウォーキング/.test(w + all) ? ['近所を歩く', '階段を使う', '遠回りして歩く'] : /ストレッチ|ヨガ/.test(w + all) ? ['肩と首をほぐす', '足と腰をほぐす', '全身をゆっくり伸ばす'] : ['スクワット', '腕立て（ひざつきでも）', '腹筋と背中']) });
        p('time', 'timer', '動いた時間', { minutes: 10, what: '運動', feeds: 'days' }, 'half'); p('count', 'counter', '今日の回数', { goal: 20, per: 'day', unit: '回', step: 5 }, 'half');
        p('days', 'calendar', '動けた日', { week: week, label: '動いた' }); p('care', 'note', '無理をしないために', { lines: ['痛みがある日は休む。', body] });
        s.small = ['着替えるだけ', '2分だけ動く']; break;
      case 'cook':
        s.emoji = '🍳'; s.color = 'shu'; s.message = '1品でも作れたら、りっぱな自炊です。'; s.first = '冷蔵庫にあるもので1品決める';
        p('pick', 'picker', '今日なに作る？', { button: '献立を引く', feeds: 'times', items: ['肉じゃが', '親子丼', '焼きそば', '野菜炒め', 'カレー', '鮭の塩焼き', '麻婆豆腐', '豚汁', 'チャーハン', 'オムライス', 'しょうが焼き', 'うどん'] });
        p('times', 'counter', '今週の自炊', { goal: week, per: 'week', unit: '回' }); p('dishes', 'collection', '作った料理', { goal: 30, unit: '品', what: '料理の名前' });
        s.small = ['みそ汁だけ作る', 'ごはんだけ炊く']; break;
      case 'tidy':
        s.emoji = '🧺'; s.color = 'sora'; s.message = '引き出し1つから、部屋は変わります。'; s.first = 'いらない物を1つ捨てる';
        p('spot', 'picker', '今日の片づけ場所', { button: '場所を引く', feeds: 'days', items: ['机の上', '引き出し1つ', '玄関のくつ', 'かばんの中', '冷蔵庫の1段', '洗面台', '本棚1段', '充電ケーブル', '紙の山', 'クローゼットの5着'] });
        p('time', 'timer', '片づける時間', { minutes: Math.min(mins, 30), what: '片づけ' }, 'half'); p('gone', 'counter', '手放した数', { goal: 100, per: 'all', unit: '個' }, 'half');
        p('turn', 'rotation', '掃除の間隔', { items: [{ name: '床', every: 3 }, { name: 'トイレ', every: 4 }, { name: 'お風呂', every: 3 }, { name: 'シーツ', every: 14 }] }); p('days', 'calendar', '片づけた日', { week: 5 });
        s.small = ['1日1個だけ手放す']; break;
      case 'people':
        s.emoji = '💌'; s.color = 'sakura'; s.message = '短い一言でも、届けばうれしいものです。'; s.first = '1人に短いメッセージを送る';
        n = /毎日/.test(all + w) ? 1 : /月1|毎月/.test(all + w) ? 30 : 7;
        p('who', 'rotation', '連絡する人', { items: [{ name: /母/.test(w) ? '母' : /父/.test(w) ? '父' : /祖母|ばあ/.test(w) ? 'おばあちゃん' : /祖父|じい/.test(w) ? 'おじいちゃん' : '家族', every: n }, { name: '友だち', every: 30 }] });
        p('topic', 'picker', '話のきっかけ', { button: '話題を引く', items: ['最近おいしかったもの', '子どもの頃の思い出', '今見ているテレビや動画', '体の調子', '次に会う日のこと', '最近笑ったこと', '教えてほしいレシピ', '季節の変わり目の話', '昔の写真のこと', '行ってみたい場所'] });
        p('memo', 'journal', '話したことメモ', { prompts: ['何を話した？', '次に聞きたいことは？', 'うれしかったことは？'] });
        s.small = ['スタンプ1つ送る']; break;
      case 'make':
        s.emoji = '🎨'; s.color = 'fuji'; s.message = '下手な1つが、次の1つを連れてきます。'; s.first = '道具を机に出しておく';
        p('time', 'timer', '作る時間', { minutes: mins, what: '練習や制作', feeds: 'days' });
        p('idea', 'picker', '今日のおだい', { button: 'おだいを引く', items: ['身近な道具', '今日の空', '好きな色だけで', '5分でやめる', '昔の作品のやり直し', '誰かへの贈り物', '音から思いつくもの', '左右反対に', 'いちばん小さく', '季節のもの'] });
        p('works', 'collection', '作ったもの', { goal: 12, unit: '作', what: '題名' }); p('days', 'calendar', '触った日', { week: 4, label: '触った' });
        s.small = ['道具に触るだけ', '3分だけ']; break;
      case 'diary':
        s.emoji = '📔'; s.color = 'sumi'; s.message = '1行でも、その日は残ります。'; s.first = '今日の1行を書く';
        p('today', 'journal', '今日の1行', { prompts: ['今日よかったことは？', '誰に感謝したい？', '今日の自分に一言', 'おいしかったものは？', '明日ひとつだけやるなら？'] }); p('days', 'calendar', '書いた日', { week: 5, label: '書いた' });
        s.small = ['1語だけ書く']; break;
      default:
        s.emoji = '🎍'; s.color = 'shu'; s.message = '小さく始めて、あとから育てましょう。'; s.first = '最初の一歩を5分だけやる';
        p('road', 'roadmap', 'ゴールまでの道のり', { steps: steps(['どうなれば成功か書く', '最初の一歩をやる', '半分まで来る', 'やりとげる'], today, deadline || yearEnd) });
        p('time', 'timer', '進める時間', { minutes: 15, what: '抱負のための時間', feeds: 'days' }); p('days', 'calendar', '進んだ日', { week: week, label: '進んだ' });
        p('memo', 'journal', '気づきメモ', { prompts: ['今日進んだことは？', 'じゃまをしたものは？', '次の小さな一歩は？'] });
        s.small = ['5分だけやる', '考えるだけの日にする'];
    }
    p('tip', 'note', 'この画面について', { lines: [tip] });
    return C.cleanSpec(s, today).spec;
  }
  function steps(names, today, end) {
    var gap = Math.max(1, Math.floor(C.diff(today, end) / names.length));
    return names.map(function (x, i) { return { name: x, due: i === names.length - 1 ? end : C.addDays(today, gap * (i + 1)) }; });
  }
  function plan(n, menu) {
    var on = { 1: [5], 2: [1, 5], 3: [0, 2, 5], 4: [0, 2, 4, 5], 5: [0, 1, 3, 4, 5], 6: [0, 1, 2, 3, 4, 5], 7: [0, 1, 2, 3, 4, 5, 6] }[n];
    return on.map(function (d, i) { return { day: C.DOW[d], todo: menu[i % menu.length] }; });
  }
  return { kindOf: kindOf, questions: questions, build: build };
})(typeof Core !== 'undefined' ? Core : null);
if (typeof module !== 'undefined') module.exports = Local;
