'use strict';
// 示例模组：进世界之后，每隔一秒在聊天栏冒一句话。
// 同学照着改里面的文字和数字就行，其余照抄。
(function () {
  if (typeof OpusMC === 'undefined' || !OpusMC.code) return;
  OpusMC.code('firstmod', function (api) {
    // every(20, fn)：每 20 个游戏刻（大约 1 秒）跑一次
    api.every(20, function () {
      if (window.game && game.ui && game.ui.message) {
        game.ui.message('[示例模组] 我在运行！', '#55FF55');
      }
    });
  });
})();
