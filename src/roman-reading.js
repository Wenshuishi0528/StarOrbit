// Original descriptions of the features in the seven December 2026 release works.
// Each card links to the publication from which the description and credits derive.
const views = {
  orion: [
    '八个视场拼成一整幅猎户座星云。沿着亮星周围的空腔向外看，发亮的气体逐渐过渡到遮住背景星光的尘带。',
    'Eight fields trace the Orion Nebula from the cavity around its bright young stars into lanes of dust that hide the stars behind them.',
    'Huit champs couvrent la nébuleuse d’Orion. Autour des jeunes étoiles brillantes, la cavité lumineuse cède la place à des bandes de poussière qui masquent les étoiles de fond.',
    'Мозаика из восьми полей охватывает туманность Ориона. Полость вокруг ярких молодых звёзд переходит в пылевые полосы, скрывающие далёкие звёзды.',
  ],
  carina: [
    '画面中央偏蓝的空腔是 Gum 31。大质量恒星的辐射在气体中塑出泡状边缘，周围的暗尘勾勒出船底座恒星形成区的轮廓。',
    'The bluish hollow near the centre is Gum 31. Radiation from massive stars shapes the rim of the bubble, edged by dark dust in the Carina star-forming region.',
    'La cavité bleutée près du centre est Gum 31. Le rayonnement des étoiles massives sculpte la bordure de la bulle, soulignée de poussière sombre.',
    'Голубоватая полость близ центра — Gum 31. Излучение массивных звёзд формирует край пузыря, очерченный полосами тёмной пыли.',
  ],
  fornax: [
    '天炉座 A（NGC 1316）明亮的核心外，有一层层很淡的恒星壳。它们记录了过去的星系并合；旁边的 NGC 1317 则保留着清楚的旋臂。',
    'Faint shells surround the bright centre of Fornax A (NGC 1316), recording past galaxy mergers. Nearby NGC 1317 shows a distinct spiral pattern.',
    'De faibles coquilles entourent le noyau de Fornax A (NGC 1316), traces de fusions passées. NGC 1317, toute proche, présente des bras spiraux bien dessinés.',
    'Слабые звёздные оболочки вокруг яркого ядра NGC 1316 хранят следы слияний галактик. Рядом видны спиральные рукава NGC 1317.',
  ],
  lmc: [
    '这幅图横跨大麦哲伦云的中央棒。在密集的星点之间能找到抱团的星团；罗曼团队也用这片拥挤的天区检验恒星亮度的测量。',
    'The mosaic crosses the central bar of the Large Magellanic Cloud. Star clusters stand out amid the crowded field that the team used to test stellar brightness measurements.',
    'La mosaïque traverse la barre centrale du Grand Nuage de Magellan. Des amas se détachent dans ce champ dense, utilisé pour tester les mesures de luminosité stellaire.',
    'Мозаика пересекает центральную перемычку Большого Магелланова Облака. Среди густого звёздного поля, использованного для проверки фотометрии, выделяются скопления.',
  ],
  'galactic-center': [
    '28 个视场连成银河系中心全景。深色尘带横过密集的星场，靠近银心的区域在这幅多波段合成图里呈橙色。',
    'Twenty-eight fields form a panorama of the Galactic Centre. Dark dust cuts across the crowded star field, and the central region appears orange in this composite.',
    'Vingt-huit champs composent ce panorama du centre galactique. Des bandes de poussière traversent le champ stellaire dense, et la région centrale apparaît orange.',
    'Панорама центра Галактики состоит из 28 полей. Тёмная пыль пересекает плотное звёздное поле, а центральная область на составном изображении выглядит оранжевой.',
  ],
  'abell-3128': [
    '这个深场以 Abell 3128 星系团为中心。带衍射尖刺的是银河系内的前景星；更远处可以看到形状各异的星系，以及被引力透镜拉长的背景影像。',
    'This deep field centres on the Abell 3128 cluster. Foreground Milky Way stars have diffraction spikes. Farther away, galaxies of many shapes include background images stretched by gravitational lensing.',
    'Ce champ profond est centré sur l’amas Abell 3128. Les étoiles de premier plan présentent des aigrettes. Plus loin, certaines galaxies de fond sont étirées par des lentilles gravitationnelles.',
    'В центре глубокого поля находится скопление Abell 3128. У звёзд переднего плана заметны дифракционные лучи. Вдали видны галактики, в том числе вытянутые гравитационным линзированием.',
  ],
  'beta-carinae': [
    '看画面中央，南船五（船底座 β 星）的眩光随日冕仪调节逐步减弱。团队用这颗亮星演示压低星光的能力，为今后观测恒星附近更暗的天体做准备。',
    'Watch the glare of Miaplacidus (Beta Carinae) fade as the coronagraph is adjusted. This bright star was a test of the starlight suppression needed to see much fainter neighbours.',
    'L’éclat de Miaplacidus (Bêta Carinae) diminue à mesure que le coronographe est réglé. Cette étoile brillante a servi à tester la suppression de la lumière nécessaire pour discerner des voisins plus faibles.',
    'По мере настройки коронографа сияние Миаплацида (Беты Киля) ослабевает. На этой яркой звезде проверили подавление света, необходимое для наблюдения гораздо более тусклых соседей.',
  ],
};
export function romanArtworkNotes(work, index) {
  const method = work.videoUrl
    ? [
        '视频保留了 NASA 发布的日冕仪观测序列。',
        'The movie preserves NASA’s published coronagraph sequence.',
        'La vidéo reprend la séquence du coronographe publiée par la NASA.',
        'Видео воспроизводит последовательность наблюдений коронографа, опубликованную NASA.',
      ][index]
    : [
        '罗曼广域成像仪（WFI）分别记录不同波段，发布团队为各波段分配颜色后合成画面。',
        'Roman’s Wide Field Instrument recorded separate bands. The release team mapped them to display colours.',
        'La caméra grand champ WFI a enregistré plusieurs bandes. L’équipe a attribué une couleur à chacune pour créer cette image.',
        'Широкоугольная камера WFI снимала в нескольких диапазонах. При подготовке изображения каждому диапазону назначили цвет.',
      ][index] +
      ' ' +
      work.observed +
      ' · ' +
      work.bands;
  return { image: views[work.id][index], method };
}
