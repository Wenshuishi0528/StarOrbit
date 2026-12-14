import { getLanguage } from './i18n.js';
const text = `lab|舱外实验|External experiments|Expériences externes|Внешние эксперименты
mounting|安装作业|Installation|Installation|Монтаж
experiment|在轨实验|Experiment|Expérience|Эксперимент
analysis|数据分析|Analysis|Analyse|Анализ
exit|返回空间站|Station|Station|На станцию
install|安装|Install|Installer|Установить
move|换位|Move|Déplacer|Перенос
retrieve|回收|Retrieve|Récupérer|Вернуть
WT|问天|Wentian|Wentian|Вэньтянь
MT|梦天|Mengtian|Mengtian|Мэнтянь
fixed|固定平台|Fixed deck|Plateforme fixe|Постоянная платформа
upper|上展开平台|Upper deck|Plateforme supérieure|Верхняя платформа
lower|下展开平台|Lower deck|Plateforme inférieure|Нижняя платформа
zenith|朝天面|Zenith|Zénith|Зенит
windward|迎风面|Ram face|Face avant|По потоку
wall|舱壁|Hull|Paroi|Корпус
resource|资源舱|Resource section|Section de ressources|Ресурсный отсек
library|仪器库|Instruments|Instruments|Приборы
material|材料暴露试验箱|Material exposure tray|Porte-échantillons|Кассета материалов
solar|光伏试验组件|Photovoltaic test cell|Cellule photovoltaïque|Фотоэлемент
temperature|温度|Temperature|Température|Температура
temperatureBox|热流与温度计|Thermal probe|Sonde thermique|Тепловой датчик
magneticBox|三轴磁强计|Triaxial magnetometer|Magnétomètre triaxial|Трёхосный магнитометр
camera|对地相机|Earth camera|Caméra terrestre|Камера Земли
oxygenBox|原子氧探测器|Atomic oxygen sensor|Sonde à oxygène atomique|Датчик атомарного кислорода
particle|粒子计数器|Particle counter|Compteur de particules|Счётчик частиц
vibrationBox|微振动传感器|Microvibration sensor|Capteur de vibrations|Датчик микровибраций
plasmaBox|等离子体探针|Plasma probe|Sonde à plasma|Плазменный зонд
uvBox|紫外辐射计|UV radiometer|Radiomètre UV|УФ-радиометр
infrared|地球红外辐射计|Earth IR radiometer|Radiomètre IR terrestre|ИК-радиометр Земли
sun|太阳观测仪|Solar photometer|Photomètre solaire|Солнечный фотометр
attitude|姿态测量仪|Attitude sensor|Capteur d’attitude|Датчик ориентации
custom|自定义仪器|Custom instrument|Instrument personnalisé|Свой прибор
samples|白漆、黑漆、裸铝、多层隔热四种试片同步暴露。|Expose four surfaces to the same orbit.|Exposer quatre surfaces sur la même orbite.|Четыре образца на одной орбите.
earthTip|建议选朝地位置，确保地球进入视场。|Use a nadir site to see Earth.|Viser le nadir pour observer la Terre.|Выберите место с видом на Землю.
sunTip|优先选择朝天平台，检查太阳入射角和视场。|Choose a zenith deck and check solar incidence.|Choisir un plateau au zénith et vérifier l’incidence.|Выберите зенит и проверьте угол падения.
ramTip|迎风面通常获得较高的原子氧通量。|Try the ram face for greater flux.|Tester la face avant pour un flux élevé.|На передней стороне поток выше.
magTip|WMM2025 适用期为 2025 至 2029 年。|WMM2025 applies from 2025 through 2029.|WMM2025 est valable de 2025 à 2029.|WMM2025 действует с 2025 по 2029 г.
source|测量量|Observable|Grandeur|Величина
site|安装位|Mount|Support|Гнездо
deck|平台|Platform|Plateforme|Платформа
all|全站|Station|Ensemble|Общий вид
near|特写|Detail|Détail|Крупно
wrist|腕端|Wrist|Poignet|Запястье
track|跟随|Follow|Suivre|Следить
preview|安装预览|Placement preview|Aperçu du montage|Предпросмотр
empty|空位|Vacant|Libre|Свободно
placed|已安装|Installed|Installé|Установлено
target|目标位|Destination|Destination|Назначение
kind|图纸位型|Diagram type|Symbole du plan|Тип на схеме
sourceBay|梦天货物气闸舱|Mengtian cargo airlock|Sas cargo de Mengtian|Грузовой шлюз Мэнтянь
ready|准备就绪|Ready|Prêt|Готово
mission|机械臂转运|Robotic transfer|Transfert robotisé|Перенос манипулятором
demo|仿真设定|Simulation settings|Paramètres simulés|Параметры модели
method|操作模式|Control|Commande|Управление
auto|自动|Automatic|Auto|Авто
assisted|辅助|Assisted|Assisté|С помощью
manual|手动|Manual|Manuel|Вручную
start|开始|Start|Lancer|Начать
planning|正在校验轨迹与间隙…|Checking path and clearance…|Vérification du trajet…|Проверяем траекторию…
pause|暂停|Pause|Pause|Пауза
resume|继续|Resume|Reprendre|Продолжить
cancel|取消|Cancel|Annuler|Отмена
arm-missing|需装配天和、问天机械臂和可用基座。|Install Tianhe and Wentian arms and available bases.|Prévoir les bras et supports de Tianhe et Wentian.|Нужны манипуляторы и базы Тяньхэ и Вэньтянь.
arm-unreachable|当前位姿无连续可达轨迹。请换位或调整太阳翼。|No continuous path. Try a different site or wing angle.|Trajet impossible. Changer de site ou orienter les ailes.|Нет траектории. Измените гнездо или угол панелей.
arm-blocked|路径受舱体、仪器或太阳翼阻挡。可尝试调整天和翼角后重新进入。|Path obstructed. Try a different site or wing angle.|Trajet bloqué. Changer de site ou orienter les ailes.|Путь перекрыт. Измените гнездо или угол панелей.
arm-relay|建议经问天朝天面 3–3 中转，分两次搬运。|Relay via Wentian zenith 3–3 in two moves.|Passer par le zénith de Wentian 3–3 en deux étapes.|Перенесите в два этапа через зенит Вэньтянь 3–3.
noDoor|请先在空间站装配梦天实验舱。|Attach Mengtian to the station first.|Installer le module Mengtian.|Сначала установите Мэнтянь.
noSite|请先选择安装位。|Choose a mount.|Choisir un support.|Выберите гнездо.
occupied|该位已占用，请选择其他位置。|Mount occupied. Choose another.|Support occupé. Choisir un autre.|Гнездо занято. Выберите другое.
capacity|一次实验最多安装 16 台仪器。|Limit of 16 instruments.|Limite de 16 instruments.|Максимум 16 приборов.
overlap|与相邻仪器包络重叠。|Adjacent hardware overlaps.|Chevauchement des instruments.|Пересечение с соседним прибором.
rating|超出平台仿真限额 220 kg 或 360 W。|Deck limit of 220 kg or 360 W exceeded.|Limite de 220 kg ou 360 W dépassée.|Превышен предел в 220 кг или 360 Вт.
powerDown|搬运前请先在「在轨实验」断电。|Switch off in Experiment before moving.|Éteindre dans Expérience avant le transfert.|Сначала отключите питание в эксперименте.
extend|气闸转向 · 外伸|Airlock deployment|Sortie du sas|Выдвижение шлюза
grapple|抓取|Capture|Capture|Захват
lift|提离|Lift|Levage|Подъём
transfer|搬运|Transfer|Transfert|Перенос
approach|接近|Approach|Approche|Сближение
align|精密对位|Alignment|Alignement|Наведение
latch|锁紧 · 释放|Latch and release|Verrouillage|Фиксация
retract|回收托盘 · 关门|Stow tray and close|Rentrée et fermeture|Закрытие шлюза
small|小臂|Small arm|Petit bras|Малый манипулятор
combined|组合臂|Combined arm|Bras combiné|Составная рука
large|大臂|Large arm|Grand bras|Большой манипулятор
clearance|最小间隙|Clearance|Marge|Зазор
torque|关节力矩|Joint torque|Couple|Момент
rateControl|播放速度|Playback speed|Vitesse de lecture|Скорость показа
speed|末端速度|Tip speed|Vitesse|Скорость
replay|叠加上次转运扰动|Replay arm disturbance|Rejouer les vibrations du bras|Повторить колебания руки
armRms|基座振动均方根|Arm base RMS|Vibration RMS du bras|СКЗ вибрации базы
vibration|振动|Vibration|Vibration|Вибрация
advance|进给|Advance|Avance|Подача
assist|辅助对位|Align|Aligner|Совместить
lock|确认锁紧|Latch|Verrouiller|Закрепить
tolerance|进给至 100%，平移偏差 ≤ 2 mm，滚转偏差 ≤ 0.5°。|Advance to 100%, within 2 mm and 0.5°.|Avancer à 100 %, écarts ≤ 2 mm et 0,5°.|Продвиньте до 100 %, допуск 2 мм и 0,5°.
rolledBack|已取消，原装配保持不变。|Cancelled. Assembly restored.|Annulé. Montage restauré.|Отменено. Сборка восстановлена.
complete|转运完成|Transfer complete|Transfert terminé|Перенос завершён
play|播放|Play|Lire|Пуск
power|电力不足|Insufficient power|Énergie insuffisante|Нехватка энергии
ok|正常|Nominal|Normal|Норма
off|已断电|Off|Hors tension|Выключен
on|已通电|Powered|Sous tension|Включён
hot|超温保护|Thermal trip|Protection thermique|Перегрев
blocked|视场遮挡|Obstructed|Vue obstruée|Обзор закрыт
miss|目标在视场外|Out of view|Hors champ|Вне поля зрения
range|超出模型适用范围|Outside model range|Hors domaine du modèle|Вне области модели
powerUp|通电自检|Power on and check|Allumer et tester|Включить и проверить
powerOff|断电|Power off|Éteindre|Выключить
testOK|自检通过|Check passed|Test réussi|Проверено
calibrate|零点标定|Zero calibration|Étalonnage du zéro|Установка нуля
calInfo|主通道标定值 = 原始值 × 增益 + 偏移。|Primary calibrated = raw × gain + offset.|Canal principal = brut × gain + décalage.|Основной канал = отсчёт × усиление + сдвиг.
run|开始实验|Run experiment|Lancer l’expérience|Запуск опыта
runAgain|重新计算|Recompute|Recalculer|Пересчитать
orbit|轨道周期|Orbit|Orbite|Виток
noOrbit|请先载入可用轨道数据。|Load an orbit first.|Charger une orbite.|Загрузите орбиту.
startTime|起始时刻|Start time|Début|Начало
duration|时长|Duration|Durée|Длительность
step|计算步长|Time step|Pas de temps|Шаг времени
limit|最多 12 000 个间隔，请增大步长。|Increase step to stay within 12,000 intervals.|Augmenter le pas pour limiter à 12 000 intervalles.|Увеличьте шаг до 12 000 интервалов или меньше.
compute|正在计算|Computing|Calcul|Расчёт
fail|无法完成计算，请检查轨道和参数。|Check the orbit and parameters.|Vérifier l’orbite et les paramètres.|Проверьте орбиту и параметры.
frozen|采用当前翼角和独立实验时钟，主场景暂停。|Wing angles held. Main clock paused.|Angles fixes et horloge principale en pause.|Углы зафиксированы, основные часы остановлены.
beginTip|请先完成仪器安装。|Install an instrument first.|Installer d’abord un instrument.|Сначала установите прибор.
bus|实验母线与环境|Power and environment|Énergie et milieu|Питание и среда
coupling|热与传感器|Thermal and sensor|Thermique et capteur|Тепло и датчик
batch|参数对照|Sweep|Comparaison|Сравнение
none|单次实验|Single run|Essai unique|Один запуск
group|工况|Run|Essai|Расчёт
notes|实验笔记|Notebook|Carnet|Заметки
model|教学仿真 · 非实测遥测|Simulated data|Données simulées|Модельные данные
export|导出|Export|Exporter|Экспорт
normal|原色|Surface|Surface|Поверхность
visibility|日照通透率|Sun clearance|Visibilité solaire|Доступ солнца
irradiance|辐照度|Irradiance|Éclairement|Облучённость
heat|净热流|Net flux|Flux net|Тепловой поток
truth|模型真值|Model|Modèle|Модель
raw|原始值|Raw|Brut|Отсчёт
cal|标定值|Calibrated|Étalonné|Коррекция
channel|测量通道|Channel|Canal|Канал
readings|仪器读数|Readings|Mesures|Показания
eclipse|地影|Eclipse|Éclipse|Затмение
lightSide|日照|Sunlit|Éclairé|Солнце
events|状态记录|Events|Événements|События
noEvents|无状态变化|No transitions|Aucun changement|Без изменений
unsampled|未采样|Not sampled|Sans mesure|Нет отсчёта
compare|对照|Compare|Comparer|Сравнить
previous|上次实验|Previous run|Essai précédent|Прошлый опыт
pin|保留对照|Pin reference|Épingler|Закрепить
unpin|移除对照|Unpin|Détacher|Убрать
plot|测量曲线|Time series|Courbes|Графики
stats|最小 · 平均 · 最大|Min · Mean · Max|Min · Moy · Max|Мин · Сред · Макс
tmin|时间 / min|Time / min|Temps / min|Время / мин
tip|拖动曲线或时间轴回放，阴影为地影。|Drag to scrub. Shading marks eclipse.|Glisser pour parcourir. Fond grisé en éclipse.|Перемотка перетаскиванием. Затмение выделено фоном.
back|背日|Back-facing|Face opposée|Обратная сторона
shadow|局部遮挡|Local shadow|Ombre locale|Местная тень
exposed|直射|Direct Sun|Soleil direct|Прямой свет
sunlight|日照比例|Sun fraction|Fraction éclairée|Освещённость
generation|发电|Generation|Production|Генерация
load|负载|Load|Charge|Нагрузка
energy|余电|Battery|Réserve|Заряд
expansion|铝架热伸长|Al frame expansion|Dilatation Al|Удлинение Al
body|机壳温度|Case temperature|Température du boîtier|Температура корпуса
netHeat|机壳净热流|Case heat flux|Flux du boîtier|Тепловой поток корпуса
light|投影直射辐照|Direct irradiance|Rayonnement direct|Прямое излучение
clear|太阳无遮挡率|Sun clearance|Visibilité solaire|Доступ солнца
fovClear|视场通畅率|Open field|Champ dégagé|Свободный обзор
white|白漆|White paint|Peinture blanche|Белая краска
black|黑漆|Black paint|Peinture noire|Чёрная краска
aluminum|裸铝|Bare Al|Aluminium nu|Алюминий
mli|多层隔热|MLI|Isolant multicouche|ЭВТИ
solarPower|组件输出|Cell output|Puissance cellule|Мощность панели
efficiency|转化效率|Efficiency|Rendement|КПД
mount|安装板温度|Base temperature|Température du support|Температура основания
magnetic|磁感应强度|Magnetic field|Champ magnétique|Магнитная индукция
swath|幅宽|Swath|Fauchée|Захват
gsd|地面采样距离|Ground sampling|Échantillonnage au sol|Разрешение
slant|斜距|Slant range|Distance oblique|Наклонная дальность
exposure|曝光量|Radiant exposure|Exposition|Экспозиция
smear|拖影|Smear|Flou|Смаз
acceleration|加速度均方根|RMS acceleration|Accélération RMS|СКЗ ускорения
gradient|重力梯度|Gravity gradient|Gradient gravitationnel|Градиент тяжести
drag|阻力加速度|Drag acceleration|Traînée|Торможение
oxygen|原子氧通量|Atomic oxygen flux|Flux d’oxygène atomique|Поток атомарного кислорода
fluence|累计注量|Fluence|Fluence|Флюенс
density|大气密度|Air density|Densité|Плотность
rate|计数率|Count rate|Taux de comptage|Скорость счёта
counts|累计计数|Integrated counts|Comptage cumulé|Счёт
rigidity|截止刚度|Cutoff rigidity|Rigidité de coupure|Жёсткость
plasma|电子数密度|Electron density|Densité électronique|Концентрация
electron|电子温度|Electron temperature|Température électronique|Температура электронов
debye|德拜长度|Debye length|Longueur de Debye|Длина Дебая
uv|紫外辐照度|UV irradiance|Irradiance UV|УФ-облучённость
dose|辐射剂量|Exposure|Dose|Доза
earthIR|地球长波辐照|Earth IR|IR terrestre|ИК Земли
brightness|等效亮温|Brightness temperature|Température de brillance|Яркостная температура
sunFlux|太阳辐照度|Solar flux|Flux solaire|Поток Солнца
incidence|入射角|Incidence|Incidence|Угол падения
diameter|太阳视直径|Solar diameter|Diamètre solaire|Диаметр Солнца
ra|赤经|RA|Ascension droite|Прямое восхождение
dec|赤纬|Dec|Déclinaison|Склонение
omega|轨道角速率|Orbital rate|Vitesse angulaire|Угловая скорость
period|采样周期|Sampling period|Période|Период
priority|供电优先级|Priority|Priorité|Приоритет
bias|固定偏差|Bias|Biais|Смещение
noise|噪声标准差|Noise σ|Bruit σ|Шум σ
gain|增益|Gain|Gain|Усиление
offset|标定偏移|Offset|Décalage|Поправка
initialC|初温|Initial|Initiale|Начальная
limitC|保护温度|Trip point|Seuil|Порог
alpha|吸收率|Absorptance|Absorption|Поглощение
epsilon|发射率|Emissivity|Émissivité|Излучение
conductance|热导|Conductance|Conductance|Проводимость
fov|全视场|Field of view|Champ|Угол обзора
exposureTime|曝光时间|Exposure time|Temps de pose|Выдержка
pixels|横向像素|Pixels|Pixels|Пиксели
mass|质量|Mass|Masse|Масса
watts|功耗|Demand|Puissance|Потребление
peakWatts|分配峰值|Peak supply|Puissance allouée|Доступный пик
baseWatts|保留负载|Base load|Charge de base|Базовая нагрузка
capacityWh|电池容量|Battery capacity|Capacité|Ёмкость
soc|初始电量比|Initial SOC|Charge initiale|Начальный заряд
mountC|背板温度|Sink temperature|Température du fond|Теплоотвод
albedo|地球反照率|Albedo|Albédo|Альбедо
densityScale|密度倍率|Density scale|Facteur de densité|Множитель плотности
activity|粒子活动倍率|Particle scale|Facteur d’activité|Активность
seed|随机种子|Seed|Graine|Зерно`;
const words = new Map(
  text.split('\n').map((r) => {
    const [k, ...v] = r.split('|');
    return [k, v];
  })
);
export const L = (k) => words.get(k)?.[{ zh: 0, en: 1, fr: 2, ru: 3 }[getLanguage()]] ?? k;
export const titleOf = (type) => L(words.has(type + 'Box') ? type + 'Box' : type);
