<div align="center">

<img src="public/halo.svg" width="56" alt="">

# Kivotos Rig Studio

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · **한국어**

블루 아카이브의 학생에게 다른 학생의 모션을 입혀 보세요. 카메라와 소리를 조절하고 브라우저에서 투명 GIF나 영상으로 저장할 수 있습니다.

**[GitHub Pages](https://kivotosrigstudio.github.io/web/)**　·　**[Hugging Face](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/)**　·　**[Android APK 다운로드](https://github.com/KivotosRigStudio/android/releases/latest/download/KivotosRigStudio-Android-universal.apk)**

Android 11+ · ARM64 / x86_64 · [설치 방법 및 계정 관련 주의 사항](https://github.com/KivotosRigStudio/android#readme)

통합 APK에 Unity EX 플레이어가 포함되어 있습니다. 기기에 저장된 게임 데이터를 읽으려면 Shizuku 권한을 허용하세요.

[![히나의 눈과 아루의 입으로 아루의 EX를 연기하는 아이리](public/guide/ko/face.webp)](https://kivotosrigstudio.github.io/web/?jp=10000&actor=Airi&sequence=Exs&t=1.2&play=0)

[EX 연출 1.2초에서 열기](https://kivotosrigstudio.github.io/web/?jp=10000&actor=Airi&sequence=Exs&t=1.2&play=0)　·　[제어실 3D 연출 열기](https://kivotosrigstudio.github.io/web/#timeline/1302429)

</div>

## 아이리로 아루의 EX 연출 재생하기

1. **캐릭터**에서 아이리를 검색해 기본 의상 카드를 누르세요. 왼쪽 위에 모델과 모션 출처가 나란히 표시됩니다.
2. **EX 연출**에서 아루를 검색해 EX를 선택하면 아이리가 연기합니다. 위 링크로 1.2초 지점을 열 수도 있습니다. 오른쪽 끝의 **↺** 를 누르면 원래 캐릭터나 배역으로 돌아갑니다.
3. 오른쪽 **조정 → 얼굴과 표정**에서 표정 동기화를 켜세요. 눈과 입을 모두 다른 캐릭터로 지정한 다음 같은 캐릭터 사용을 끄세요. 눈은 히나, 입은 아루를 선택하세요.
4. **원본 카메라**로 배경과 효과를 켜고 **전투 연계**에서 스킬을 고르세요. 재생 막대를 컷인에서 전투로 옮겨 두 구간을 한 번에 자를 수 있습니다.

`?` 키나 상단 책 버튼으로 16쪽 안내를 엽니다. 파란 번호나 항목 제목을 누르면 확대됩니다. **전체 보기**를 누르면 돌아갑니다.

![공통 필터와 확대할 수 있는 번호 네 개가 표시된 안내 화면](docs/media/showcase-guide-ko.webp)

## 배우와 부위를 한 화면에서 선택하기

| 목표 | 조작 |
| --- | --- |
| 같은 자세 비교 | 모션이나 EX를 고르고 스페이스로 멈추세요. 모델을 눌러 캐릭터를 바꿔도 현재 프레임은 유지됩니다. PC에서는 카드에 마우스를 올리고 모션을 눌러 출처만 바꿀 수 있습니다. |
| 의상이나 EX 찾기 | `/` 키로 이름, 의상, ID를 검색하세요. 필터에서 학원, 의상, 캐릭터 유형, 리소스를 조합하고 결과 보기를 누르세요. 별표로 즐겨찾기에 등록할 수 있습니다. |
| 모션 찾기 | 모션 탭은 현재 출처의 내장 클립을 EX 컷인부터 보여 줍니다. 이름을 눌러 출처를 고르거나 ×로 전체를 표시하세요. 캐릭터나 모션을 검색해 클립을 누르면 재생됩니다. |
| 헤일로만 빌리기 | 헤일로에서 미카를 고르고 해당 행을 잠근 뒤 무작위 조합을 누르세요. 몸, 머리, 무기도 따로 고를 수 있습니다. 무기와 헤일로는 숨기거나 위치를 조절할 수 있습니다. |
| 자세와 화면 조정 | 조정에서 부위별 혼합, 루트, 물리, 좌우 반전, 뼈대 매핑과 부착 위치를 바꿉니다. 무대에서 셰이딩, 외곽선, 조명, 그림자, 격자를 확인하세요. |
| 캐릭터 들기 | 편성 들기를 선택하고 캐릭터를 끌었다가 놓으세요. 빈 곳을 끌면 시점이 회전합니다. |

## 합동 승리부터 3D 연출까지

- **합동 → 합동 승리**에서 히나(드레스)와 아코(드레스)를 여세요. 조정 → 배역 및 교체에서 슬롯의 초상화를 누른 뒤 몸을 고르세요. 다른 슬롯 아래의 교체 아이콘을 누르면 자리와 모션은 그대로 두고 캐릭터를 맞바꿉니다. 위쪽 +와 ×로 슬롯을 추가하거나 삭제합니다.
- **합동 → 자유 편성**에서는 클립 1~4개를 추가하세요. 같은 컷이나 같은 승리 조합은 원래 배치를 유지할 수 있습니다. 로컬 파일에서 조합별로 `.joint.br` 또는 `.glb`를 지정하세요.
- **카페**에서 다인용 가구만 표시하고 새해 테이블을 선택하세요. 주인공은 아루, 파트너 1은 아카네로 지정하고 상호작용을 재생하세요. 가져오기 영역에 GLB, ZIP 가구 팩, 파일 묶음도 놓을 수 있습니다.
- **가구와 소품 → 무기와 소품**에서 모델 메시를 읽고 메시 그룹과 왼손 뼈대를 고른 뒤 소품만 부착하세요. 자세도 맞추려면 모션과 소품을 함께 불러오세요.
- **3D 연출**에서 제어실 전체 장면을 2초에 멈추세요. 오른쪽 호시노 슬롯에서 몸을 아이리로 바꾸면 2번의 히나는 유지됩니다. 원본 카메라로 재생하고 자유 카메라로 뒷모습을 확인하세요. 지원되는 컷은 스튜디오에서 세밀하게 조정할 수 있습니다.

![제어실의 원본 카메라와 두 배역 슬롯](public/guide/ko/story.webp)

## 투명 GIF와 소리 있는 영상 저장하기

1. 마우스 왼쪽으로 끌어 회전하고 오른쪽으로 끌어 이동하세요. 휠로 확대하고 스페이스로 정지한 뒤 `←` / `→` 키로 한 프레임씩 이동합니다. 휴대폰 세로 화면에서는 아래쪽, 가로 화면에서는 위쪽 메뉴에서 모드를 바꾸세요. 둥근 점으로 재생 위치를 옮기고 파란 손잡이로 구간을 조정하세요. 네 방향 화살표를 누르면 미리보기가 커집니다.
2. **내보내기**를 여세요. 3D 연출에서는 오른쪽 **이미지 및 영상 내보내기**를 사용합니다. 구도를 정하고 원본, 프리셋, 직접 지정한 해상도 중 하나를 고르세요. 프로필 사진은 1∶1을 써 보세요.
3. **480 px, 15 fps, 투명, 3초 자르기**로 시작하세요. 시작과 끝을 확인한 뒤 고급 옵션에서 GIF 팔레트와 품질을 조절해 저장하세요. 한 장은 PNG, 연속 이미지는 PNG ZIP을 고릅니다.
4. **음악**에서 곡을 미리 듣고 현재 배경 음악으로 설정하세요. 음악, 음성, 효과음의 크기를 맞추고 오디오 포함을 켜세요. 브라우저가 지원하는 MP4나 WebM으로 내보내세요. MP4의 투명 영역은 배경색으로 채워집니다. GIF는 무음입니다.

![투명 배경과 3초 구간을 지정한 내보내기 화면](public/guide/ko/export.webp)

## 내 컴퓨터에서 열기

WebGL 2를 지원하는 브라우저가 필요합니다. 모델, 음악, 장면은 선택할 때 불러오므로 큰 장면은 처음 열 때 시간이 걸립니다. 배포된 설정으로 미리 보려면 Node.js 25와 npm을 사용하세요.

```sh
git clone https://github.com/KivotosRigStudio/web.git
cd web
npm ci
npm run build:published
npm run preview -- --mode published --base=/kivotos-rig-studio/
```

Vite가 출력한 주소를 여세요. 공개 테스트는 `npm test`, GitHub Pages 빌드는 `npm run build -- --mode published --base=/web/`으로 실행합니다. 두 사이트는 같은 [데이터 버전](vite.config.ts)을 사용합니다. 저장소와 같은 위치에 프로젝트용 로컬 리소스 폴더가 있다면 `npm run build:local`과 `npm run preview:local`로 열고 `npm run test:local`로 검증할 수 있습니다. 소스만 내려받으면 전체 게임 리소스는 포함되지 않습니다.

[GitHub Pages](.github/workflows/pages.yml) · [Space](https://huggingface.co/spaces/8Cx4SQBvJJYvLt/kivotos-studio) · [실행 데이터](https://huggingface.co/datasets/8Cx4SQBvJJYvLt/kivotos-studio-data) · [소스 미러](https://huggingface.co/datasets/8Cx4SQBvJJYvLt/kivotos-studio-source)

[EX](docs/jp-ex-development.md) · [Cafe](docs/cafe-development.md) · [Recast](docs/recast-development.md) · [pack.json](tools/README-furniture-extract.md) · [Proxy](deploy/cloudflare-worker.js)

## 피드백, 참고 자료 및 라이선스

[오류를 신고](https://github.com/KivotosRigStudio/web/issues)할 때 브라우저, 모델과 모션 출처의 이름, 클립과 문제가 발생한 시점을 적어 주세요. 내보내기 문제는 형식, 크기, 프레임 속도도 알려 주세요. [PR](https://github.com/KivotosRigStudio/web/pulls)도 환영합니다. 개인 정보나 게임 리소스는 첨부하지 마세요.

[bluearchive.wiki](https://bluearchive.wiki/wiki/Models) · [BlueArchiveModels](https://github.com/lihaohong6/BlueArchiveModels) · [MirahezeDevScripts](https://github.com/lihaohong6/MirahezeDevScripts) · [SD_archive](https://github.com/dxsworks/SD_archive)

[Three.js](https://threejs.org/) · [React](https://react.dev/) · [Zustand](https://zustand-demo.pmnd.rs/) · [gifenc](https://github.com/mattdesl/gifenc) · [fflate](https://github.com/101arrowz/fflate) · [Mediabunny](https://mediabunny.dev/) · [Lucide](https://lucide.dev/)

비공식 비영리 팬 프로젝트로 NEXON Games 및 Yostar와 관련이 없습니다. 블루 아카이브의 캐릭터, 모델, 일러스트, 애니메이션과 음원에 대한 권리는 각각의 권리자에게 있습니다. MIT 라이선스는 프로젝트 코드에 적용됩니다.

[MIT License](LICENSE)
