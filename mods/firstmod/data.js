'use strict';
// 示例模组的“登记表”：这个模组叫什么、加了多少方块/物品。
// 只写玩法（code.js）不改方块物品的模组，这个文件照抄即可，只改名字。
(function () {
  if (typeof Mods !== 'undefined' && Mods.register) {
    Mods.register('firstmod', { name: '示例模组', blocks: 0, items: 0, tiles: 0 });
  }
})();
