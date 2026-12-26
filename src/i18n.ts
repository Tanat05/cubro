export type Language = 'en' | 'ko' | 'ja';

export const LANGUAGE_STORAGE_KEY = 'cubro_lang_v1';

export const LANGUAGE_OPTIONS: ReadonlyArray<{ code: Language; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'ko', label: '한국어' },
  { code: 'ja', label: '日本語' },
];

export interface Translations {
  appName: string;
  mapAriaLabel: string;
  mapControlsAria: string;
  bottomBarAria: string;
  close: string;

  // Map controls
  alignNorth: string;
  zoomIn: string;
  zoomOut: string;
  switchTo2D: string;
  switchTo3D: string;
  trackingLocation: string;
  myLocation: string;
  texturePack: string;

  // Bottom tabs
  tabSearch: string;
  tabRoute: string;
  tabSettings: string;

  // Search panel
  searchTitle: string;
  searchPlaceholder: string;
  searchSubmitting: string;
  searchSubmit: string;
  searchLoadingMsg: string;
  searchNoResults: string;
  searchExamples: string;
  routeHere: string;

  // Route panel
  routeTitle: string;
  routeFromPlaceholder: string;
  routeToPlaceholder: string;
  useMyLocation: string;
  swapRouteTitle: string;
  swapRoute: string;
  modeDriving: string;
  modeWalking: string;
  routeFinding: string;
  routeFind: string;
  routeClear: string;

  // Settings panel
  settingsTitle: string;
  languageLabel: string;
  languageDesc: string;
  placeLabelsTitle: string;
  placeLabelsDesc: string;
  roadLabelsTitle: string;
  roadLabelsDesc: string;
  poiLabelsTitle: string;
  poiLabelsDesc: string;
  buildingsTitle: string;
  buildingsDesc: string;
  waterDepthTitle: string;
  waterDepthDesc: string;
  blockRoadsTitle: string;
  blockRoadsDesc: string;
  terrainElevTitle: string;
  terrainElevDesc: string;
  lowQualityTitle: string;
  lowQualityDesc: string;
  managePackTitle: string;
  defaultTexturesShort: string;

  // Texture pack modal
  packModalSubtitle: string;
  packApplied: (name: string, count: number) => string;
  packDefaultActive: string;
  packDropTitle: string;
  packDropHintPrefix: string;
  packDropHintPath: string;
  packDropHintLocal: string;
  packLoadingBtn: string;
  packLoadBtn: string;
  packResetBtn: string;
  packGridTitle: (loaded: number, total: number) => string;

  // Toasts
  toastPackApplied: (name: string, matched: number, total: number) => string;
  toastPackNoTextures: string;
  toastPackReadError: string;
  toastPackReset: string;
  toastGeoUnsupported: string;
  toastTrackingStarted: string;
  toastGeoDenied: string;
  toastGeoUnavailable: string;
  toastSearchEmpty: string;
  toastSearchFailed: string;
  toastStartSetToMyLoc: string;
  toastStartMyLocFailed: string;
  toastRouteNeedBoth: string;
  toastRouteStartNotFound: string;
  toastRouteEndNotFound: string;
  toastRouteFailed: string;
  toastRouteCleared: string;

  // Live navigation
  startNav: string;
  stopNav: string;
  voiceOn: string;
  voiceOff: string;
  navArrived: string;
  navStarted: string;
  navEnded: string;
  remaining: string;
}

const EN: Translations = {
  appName: 'Cubro',
  mapAriaLabel: 'Cubro Map',
  mapControlsAria: 'Map controls',
  bottomBarAria: 'Bottom navigation',
  close: 'Close',

  alignNorth: 'Align North',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  switchTo2D: 'Switch to 2D map',
  switchTo3D: 'Switch to 3D map',
  trackingLocation: 'Tracking location',
  myLocation: 'My location',
  texturePack: 'Texture pack',

  tabSearch: 'Search',
  tabRoute: 'Directions',
  tabSettings: 'Settings',

  searchTitle: 'Search',
  searchPlaceholder: 'Search places, addresses, or stations',
  searchSubmitting: 'Searching',
  searchSubmit: 'Search',
  searchLoadingMsg: 'Searching for places...',
  searchNoResults: 'No matching places found',
  searchExamples: 'Try: Seoul Station, N Seoul Tower, Eiffel Tower',
  routeHere: 'Directions',

  routeTitle: 'Directions',
  routeFromPlaceholder: 'Start location',
  routeToPlaceholder: 'Destination',
  useMyLocation: 'My loc',
  swapRouteTitle: 'Swap start and destination',
  swapRoute: 'Swap',
  modeDriving: 'Drive',
  modeWalking: 'Walk',
  routeFinding: 'Routing...',
  routeFind: 'Get route',
  routeClear: 'Clear route',

  settingsTitle: 'Settings',
  languageLabel: 'Language',
  languageDesc: 'Choose interface language',
  placeLabelsTitle: 'Place labels',
  placeLabelsDesc: 'Cities, districts, rivers, and sea names',
  roadLabelsTitle: 'Road labels',
  roadLabelsDesc: 'Road numbers and street names',
  poiLabelsTitle: 'Places & POIs',
  poiLabelsDesc: 'Nearby shops and facility icons',
  buildingsTitle: 'Buildings',
  buildingsDesc: 'Show building footprints and 3D voxels',
  waterDepthTitle: '1m water depth',
  waterDepthDesc: 'Recess rivers and seas 1m below land in 3D',
  blockRoadsTitle: 'Block roads',
  blockRoadsDesc: 'Render roads using Minecraft block textures',
  terrainElevTitle: 'Terrain elevation',
  terrainElevDesc: 'Stack 1m blocks using real-world DEM height',
  lowQualityTitle: 'Pixel Lite mode',
  lowQualityDesc: 'Fast retro flat Minecraft look with plank & brick roofs',
  managePackTitle: 'Texture pack',
  defaultTexturesShort: 'Default',

  packModalSubtitle: 'Load a local Minecraft .jar / .zip safely on your device',
  packApplied: (name, count) => `Active · ${name} (${count} blocks)`,
  packDefaultActive: 'Using default textures',
  packDropTitle: 'Drop a file here or click to choose',
  packDropHintPrefix: 'Example path: ',
  packDropHintPath: '.minecraft/versions/<version>/<version>.jar',
  packDropHintLocal: 'Never uploaded — stored only on this device.',
  packLoadingBtn: 'Loading...',
  packLoadBtn: 'Load .jar / .zip',
  packResetBtn: 'Reset default',
  packGridTitle: (loaded, total) => `Active block textures (${loaded}/${total})`,

  toastPackApplied: (name, matched, total) => `Applied ${name} (${matched}/${total} blocks)`,
  toastPackNoTextures: 'No Minecraft block textures found in this archive',
  toastPackReadError: 'Could not read file. Make sure it is a .jar or .zip archive',
  toastPackReset: 'Restored default textures',
  toastGeoUnsupported: 'Geolocation is not supported in this browser',
  toastTrackingStarted: 'Live location & heading tracking started',
  toastGeoDenied: 'Location permission is required for My Location',
  toastGeoUnavailable: 'Could not determine your location. Please try again',
  toastSearchEmpty: 'No search results found',
  toastSearchFailed: 'Place search failed. Please try again later',
  toastStartSetToMyLoc: 'Start set to your current location',
  toastStartMyLocFailed: 'Could not fetch your current location',
  toastRouteNeedBoth: 'Please enter both start and destination',
  toastRouteStartNotFound: 'Start location not found',
  toastRouteEndNotFound: 'Destination not found',
  toastRouteFailed: 'Could not find a route. Please try again later',
  toastRouteCleared: 'Route cleared',

  startNav: 'Start',
  stopNav: 'End',
  voiceOn: 'Voice on',
  voiceOff: 'Muted',
  navArrived: 'You have arrived',
  navStarted: 'Turn-by-turn navigation started',
  navEnded: 'Navigation ended',
  remaining: 'left',
};

const KO: Translations = {
  appName: '큐브로',
  mapAriaLabel: '큐브로 지도',
  mapControlsAria: '지도 컨트롤',
  bottomBarAria: '하단 제어바',
  close: '닫기',

  alignNorth: '북쪽 정렬',
  zoomIn: '확대',
  zoomOut: '축소',
  switchTo2D: '2D 지도로 보기',
  switchTo3D: '3D 지도로 보기',
  trackingLocation: '내 위치 추적 중',
  myLocation: '내 위치',
  texturePack: '텍스처 팩',

  tabSearch: '위치 검색',
  tabRoute: '길찾기',
  tabSettings: '설정',

  searchTitle: '위치 검색',
  searchPlaceholder: '장소, 주소, 역 이름을 검색해 보세요',
  searchSubmitting: '검색 중',
  searchSubmit: '검색',
  searchLoadingMsg: '장소를 찾고 있어요...',
  searchNoResults: '일치하는 장소를 찾지 못했어요',
  searchExamples: '예: 서울역, 남산타워, 경복궁',
  routeHere: '여기로 길찾기',

  routeTitle: '길찾기',
  routeFromPlaceholder: '출발지 입력',
  routeToPlaceholder: '도착지 입력',
  useMyLocation: '내 위치',
  swapRouteTitle: '출발/도착 바꾸기',
  swapRoute: '전환',
  modeDriving: '자동차',
  modeWalking: '도보',
  routeFinding: '탐색 중...',
  routeFind: '경로 찾기',
  routeClear: '경로 지우기',

  settingsTitle: '설정',
  languageLabel: '언어',
  languageDesc: '화면 표시 언어 선택',
  placeLabelsTitle: '지명 표시',
  placeLabelsDesc: '도시, 동네, 강·바다 이름 표시',
  roadLabelsTitle: '도로명 표시',
  roadLabelsDesc: '도로 번호 및 길 이름 라벨',
  poiLabelsTitle: '가게·POI 표시',
  poiLabelsDesc: '주변 시설 및 상점 아이콘',
  buildingsTitle: '건물 표시',
  buildingsDesc: '지도 위 건물 외형 및 3D 입체',
  waterDepthTitle: '수면 1m 입체 깊이',
  waterDepthDesc: '확대 시 강·바다를 육지보다 1m 낮게 표현',
  blockRoadsTitle: '도로 블록 표현',
  blockRoadsDesc: '도로를 마인크래프트 블록(아스팔트·조약돌·흙길)으로 표현',
  terrainElevTitle: '지형 고도 (산·언덕 블록)',
  terrainElevDesc: '실제 해발 고도 데이터로 1m 블록 지형을 쌓아 표현',
  lowQualityTitle: '저품질 픽셀 모드',
  lowQualityDesc: '가볍고 레트로한 마크 느낌의 평면 나무·벽돌 지붕 지도',
  managePackTitle: '텍스처 팩 관리',
  defaultTexturesShort: '기본 텍스처',

  packModalSubtitle: '원본 마인크래프트 .jar / .zip을 기기에서만 안전하게 불러와요',
  packApplied: (name, count) => `적용됨 · ${name} (${count}종)`,
  packDefaultActive: '기본 텍스처 사용 중',
  packDropTitle: '파일을 끌어다 놓거나 버튼을 눌러 주세요',
  packDropHintPrefix: '경로 예시: ',
  packDropHintPath: '.minecraft/versions/<버전>/<버전>.jar',
  packDropHintLocal: '서버에 업로드되지 않고 이 기기에만 저장돼요.',
  packLoadingBtn: '불러오는 중...',
  packLoadBtn: '마크 .jar / .zip 불러오기',
  packResetBtn: '기본값 복원',
  packGridTitle: (loaded, total) => `적용된 블록 텍스처 (${loaded}/${total})`,

  toastPackApplied: (name, matched, total) => `${name} 적용 완료 (${matched}/${total}종)`,
  toastPackNoTextures: '파일 안에서 마인크래프트 블록 텍스처를 찾지 못했어요',
  toastPackReadError: '텍스처 파일을 읽지 못했어요. .jar 또는 .zip 파일인지 확인해 주세요',
  toastPackReset: '기본 텍스처로 복원했어요',
  toastGeoUnsupported: '이 브라우저에서는 위치 기능을 지원하지 않아요',
  toastTrackingStarted: '실시간 위치·방향 추적을 시작했어요',
  toastGeoDenied: '현재 위치를 쓰려면 위치 권한이 필요해요',
  toastGeoUnavailable: '위치를 확인하지 못했어요. 잠시 후 다시 시도해 주세요',
  toastSearchEmpty: '검색 결과가 없어요',
  toastSearchFailed: '장소 검색에 실패했어요. 잠시 후 다시 시도해 주세요',
  toastStartSetToMyLoc: '출발지를 내 위치로 설정했어요',
  toastStartMyLocFailed: '현재 위치를 가져오지 못했어요',
  toastRouteNeedBoth: '출발지와 도착지를 모두 입력해 주세요',
  toastRouteStartNotFound: '출발지를 찾지 못했어요',
  toastRouteEndNotFound: '도착지를 찾지 못했어요',
  toastRouteFailed: '경로를 찾지 못했어요. 잠시 후 다시 시도해 주세요',
  toastRouteCleared: '경로를 지웠어요',

  startNav: '안내 시작',
  stopNav: '종료',
  voiceOn: '음성 켜짐',
  voiceOff: '음소거',
  navArrived: '목적지에 도착했어요',
  navStarted: '실시간 길안내를 시작했어요',
  navEnded: '길안내를 종료했어요',
  remaining: '남음',
};

const JA: Translations = {
  appName: 'Cubro',
  mapAriaLabel: 'Cubro マップ',
  mapControlsAria: '地図コントロール',
  bottomBarAria: 'ボトムバー',
  close: '閉じる',

  alignNorth: '北向きに戻す',
  zoomIn: '拡大',
  zoomOut: '縮小',
  switchTo2D: '2Dマップに切替',
  switchTo3D: '3Dマップに切替',
  trackingLocation: '現在地を追跡中',
  myLocation: '現在地',
  texturePack: 'テクスチャパック',

  tabSearch: '検索',
  tabRoute: 'ルート',
  tabSettings: '設定',

  searchTitle: '場所を検索',
  searchPlaceholder: '場所・住所・駅名を検索',
  searchSubmitting: '検索中',
  searchSubmit: '検索',
  searchLoadingMsg: '場所を検索しています...',
  searchNoResults: '一致する場所が見つかりませんでした',
  searchExamples: '例: 東京駅, スカイツリー, 渋谷',
  routeHere: 'ここへのルート',

  routeTitle: 'ルート検索',
  routeFromPlaceholder: '出発地を入力',
  routeToPlaceholder: '目的地を入力',
  useMyLocation: '現在地',
  swapRouteTitle: '出発地と目的地を入れ替え',
  swapRoute: '入替',
  modeDriving: '車',
  modeWalking: '徒歩',
  routeFinding: '検索中...',
  routeFind: 'ルート検索',
  routeClear: 'ルート消去',

  settingsTitle: '設定',
  languageLabel: '言語',
  languageDesc: '表示言語を選択',
  placeLabelsTitle: '地名表示',
  placeLabelsDesc: '都市・地域・川・海の名称',
  roadLabelsTitle: '道路名表示',
  roadLabelsDesc: '道路番号・通り名のラベル',
  poiLabelsTitle: '店舗・POI表示',
  poiLabelsDesc: '周辺の施設・ショップアイコン',
  buildingsTitle: '建物表示',
  buildingsDesc: '建物の形状と3Dボクセル表示',
  waterDepthTitle: '水面の1m立体表示',
  waterDepthDesc: '拡大時に川や海を陸より1m低く表示',
  blockRoadsTitle: '道路ブロック表現',
  blockRoadsDesc: '道路をマインクラフト風ブロックで描画',
  terrainElevTitle: '地形の標高（山・丘）',
  terrainElevDesc: '実標高データで1mブロック地形を生成',
  lowQualityTitle: '軽量ピクセルモード',
  lowQualityDesc: '軽快でレトロなマイクラ風の平面木材・レンガ屋根マップ',
  managePackTitle: 'テクスチャパック管理',
  defaultTexturesShort: 'デフォルト',

  packModalSubtitle: 'ローカルのMinecraft .jar / .zipを端末内のみで読み込みます',
  packApplied: (name, count) => `適用中 · ${name} (${count}種)`,
  packDefaultActive: 'デフォルトテクスチャ使用中',
  packDropTitle: 'ファイルをドロップまたはボタンから選択',
  packDropHintPrefix: 'パス例: ',
  packDropHintPath: '.minecraft/versions/<version>/<version>.jar',
  packDropHintLocal: 'サーバーへ送信されず、この端末内のみに保存されます。',
  packLoadingBtn: '読み込み中...',
  packLoadBtn: '.jar / .zip を読み込む',
  packResetBtn: 'デフォルトに戻す',
  packGridTitle: (loaded, total) => `適用中のブロックテクスチャ (${loaded}/${total})`,

  toastPackApplied: (name, matched, total) => `${name} を適用しました (${matched}/${total}種)`,
  toastPackNoTextures: 'アーカイブ内にMinecraftのブロックテクスチャが見つかりません',
  toastPackReadError: 'ファイルを読み込めませんでした。.jar または .zip を確認してください',
  toastPackReset: 'デフォルトテクスチャに戻しました',
  toastGeoUnsupported: 'このブラウザは位置情報に対応していません',
  toastTrackingStarted: 'リアルタイム位置・方角の追跡を開始しました',
  toastGeoDenied: '現在地を使うには位置情報の許可が必要です',
  toastGeoUnavailable: '位置情報を取得できませんでした。もう一度お試しください',
  toastSearchEmpty: '検索結果が見つかりませんでした',
  toastSearchFailed: '検索に失敗しました。しばらくしてからお試しください',
  toastStartSetToMyLoc: '出発地を現在地に設定しました',
  toastStartMyLocFailed: '現在地を取得できませんでした',
  toastRouteNeedBoth: '出発地と目的地を入力してください',
  toastRouteStartNotFound: '出発地が見つかりませんでした',
  toastRouteEndNotFound: '目的地が見つかりませんでした',
  toastRouteFailed: 'ルートが見つかりませんでした。しばらくしてからお試しください',
  toastRouteCleared: 'ルートを消去しました',

  startNav: '案内開始',
  stopNav: '終了',
  voiceOn: '音声オン',
  voiceOff: 'ミュート',
  navArrived: '目的地に到着しました',
  navStarted: 'リアルタイム案内を開始しました',
  navEnded: '案内を終了しました',
  remaining: '残り',
};

const DICTS: Record<Language, Translations> = {
  en: EN,
  ko: KO,
  ja: JA,
};

export function loadLanguage(): Language {
  try {
    const raw = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (raw === 'en' || raw === 'ko' || raw === 'ja') return raw;
  } catch {
    // ignore storage errors
  }
  return 'en';
}

export function saveLanguage(lang: Language): void {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // ignore storage errors
  }
}

export function getTranslations(lang: Language): Translations {
  return DICTS[lang] ?? EN;
}

export function formatDurationLocalized(seconds: number, lang: Language): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (lang === 'ko') return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
    if (lang === 'ja') return m > 0 ? `${h}時間${m}分` : `${h}時間`;
    return m > 0 ? `${h} hr ${m} min` : `${h} hr`;
  }
  if (lang === 'ko') return `${mins}분`;
  if (lang === 'ja') return `${mins}分`;
  return `${mins} min`;
}

export function formatTurnInstruction(
  type: string,
  modifier: string,
  roadName: string,
  lang: Language,
): string {
  const cleanRoad = roadName && roadName !== 'undefined' ? roadName.trim() : '';

  if (type === 'arrive') {
    return lang === 'ko'
      ? '목적지 도착'
      : lang === 'ja'
        ? '目的地に到着'
        : 'Arrive at destination';
  }

  let action: string;
  if (modifier.includes('uturn')) {
    action = lang === 'ko' ? '유턴' : lang === 'ja' ? 'Uターン' : 'Make a U-turn';
  } else if (modifier.includes('left')) {
    action = lang === 'ko' ? '좌회전' : lang === 'ja' ? '左折' : 'Turn left';
  } else if (modifier.includes('right')) {
    action = lang === 'ko' ? '우회전' : lang === 'ja' ? '右折' : 'Turn right';
  } else if (type === 'depart') {
    action = lang === 'ko' ? '출발 · 직진' : lang === 'ja' ? '出発 · 直進' : 'Head straight';
  } else {
    action = lang === 'ko' ? '직진' : lang === 'ja' ? '直進' : 'Continue straight';
  }

  if (!cleanRoad) return action;
  if (lang === 'ko') return `${cleanRoad} 방면 ${action}`;
  if (lang === 'ja') return `${cleanRoad} 方面へ${action}`;
  return `${action} onto ${cleanRoad}`;
}

