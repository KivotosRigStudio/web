<div align="center">

<img src="public/halo.svg" alt="Kivotos Rig Studio 헤일로 엠블럼" width="64" height="64" />

# KIVOTOS RIG STUDIO

**블루 아카이브 3D SD 학생 크로스 리타게팅(본 스왑) · 소품 및 가구 상호작용 · 멀티 슬롯 합동 승리 캐스트 교체 · 원본 해상도 투명 GIF 스튜디오**

<p>
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <strong>한국어</strong>
</p>

<p>
  <a href="https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/">Hugging Face</a>
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=0F1B2D" alt="React 19" />
  <img src="https://img.shields.io/badge/Three.js-WebGL2-000000?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Zero_Model_Storage-Wiki_%EC%8B%A4%EC%8B%9C%EA%B0%84_%EC%97%B0%EB%8F%99-0FA968?style=flat-square" alt="Zero Model Storage" />
  <img src="https://img.shields.io/badge/i18n-%ED%95%9C_%7C_%E4%B8%AD_%7C_%E6%97%A5_%7C_EN-6366F1?style=flat-square" alt="4개 국어 지원" />
  <img src="https://img.shields.io/badge/License-MIT-334155?style=flat-square" alt="MIT License" />
</p>

<p>
  <strong>👉 <a href="https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/">브라우저에서 바로 체험하기 (Hugging Face Spaces)</a></strong>
</p>

<br />

<img src="docs/media/hero-light.png" alt="Kivotos Rig Studio — 간결해진 SCHALE 라이트 워크벤치" width="960" />

</div>

---

## ✨ 주요 기능

**배역** 탭에서 3D 스토리의 캐릭터를 바꾸고 배경을 켜거나 끌 수 있습니다. 승리 연출의 배역을 서로 바꾸거나 최대 네 가지 동작을 조합할 수 있습니다. [↗](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html?library=recast)

- **모델 무저장 · 위키 & SchaleDB 자동 동기화 (저장소 내 `.glb` 0개)** — [`bluearchive.wiki`](https://bluearchive.wiki/wiki/Models)의 최신 145명 학생 / 289개 모델 카탈로그를 실시간 스트리밍하며, 위키에 신규 학생·의상이 추가되면 SchaleDB에서 4개 국어 이름·학원·투명 일러스트를 자동 보완합니다(주간 GitHub Actions 스냅샷 동기화 포함).
- **직관적인 「대상 선택 → 카드 클릭」 및 균일 두상 투명 일러스트 카드** — 모든 289개 카드에 머리 크기를 균일하게 맞춘 투명 상반신 일러스트를 적용했습니다. `/` 키 4개 국어 검색, **145명 공식 학원 필터**, 의상·소품 태그, **최근 선택** 바를 지원합니다.
- **듀얼 리그 월드 공간 리타게팅 + 메쉬 깨짐 방지 가드** — 어떤 학생 A에게도 어떤 학생 B의 모션을 자연스럽게 적용합니다. 차량·탑승 학생의 크로스 리타게팅 자동 접지 보정, 가면 캐릭터 눈 트랙 보호, 접힌 `switch*` 모프와 케이블 연결 무기 자동 숨김으로 폴리곤 깨짐을 방지합니다.
- **애니메이션 소프트 조명, 단계적 조정 패널 & Verlet 스프링 물리** — 원본 무조명, 커스텀 Half-Lambert **소프트 조명**(헤일로·눈·입·베이크 외곽선 유지), 와이어프레임을 지원합니다.
- **헤일로 교체, A/B/C 무기 매트릭스, 217개 내장 소품 & 카페 가구 팩** — **헤일로 출처(배우 A / 모션 B / 제공자 C / 숨기기)** 를 원클릭 전환하며 회전·트레일 애니메이션 유지 및 위치·회전·크기 미세 조정을 지원합니다. 키보드·전차·푸드바이크·비치체어·악보 등 217개 모델의 내장 소품 개별 제어, **A / B / C 무기 매트릭스**, 외부 **카페 가구 상호작용 팩**(`.glb` / `.zip` + `pack.json`) 드래그 앤 드롭을 지원합니다.
- **공식 16종 2~4인 합동 승리 포즈 & 원클릭 배역 교체** — 16개 공식 합동 승리 조합(및 토라마루 전차·메이드 쌍둥이 EX·방과후 디저트부 4인 밴드)을 정확한 좌표와 `시작 → 종료` 연결로 재생하며 모든 슬롯을 원하는 학생으로 즉시 교체할 수 있습니다.
- **프레임 정밀 · 원본 해상도 투명 GIF / PNG ZIP / WebM / MP4 내보내기** — `1:1` 정사각형 뷰파인더가 클립 전체 구간(헤일로·긴 무기 포함)을 자동 프레이밍하며 기본 **원본 해상도(1:1 DPR)**와 섬세한 25% 외곽선, 깔끔한 투명 GIF를 출력합니다. 60 FPS를 선택하면 GIF는 클립 길이를 유지하기 위해 50 FPS로 내보내고, PNG ZIP, WebM, MP4는 60 FPS로 내보냅니다.
- **EX 스킬 연출** · 캐릭터 목록에서 모션 B를 선택한 다음 EX 스킬 연출에서 현재 학생으로 재생을 누르세요. 컷인 전체가 가운데에 표시되며 기본 내보내기 화면비는 원본과 같은 16:9입니다. 일본판 학생 및 의상 284개 항목을 포함합니다. 「EX 컷인과 스킬 이어 재생」을 켜면 컷인과 해당 전투 모션을 한 타임라인에서 재생하고 내보낼 수 있습니다. 291개의 컷인은 일본판 카메라, 조명, 배경과 이펙트를 재생할 때 불러옵니다. 모든 컷인에서 원래 학생의 재생 화면을 실제 게임 영상의 같은 장면과 비교했습니다.
- **학생 들기와 카페 파트너** — 단독 화면의 손 버튼에서 동작을 고르고 학생을 드래그하세요. 놓으면 착지하고 Esc로 취소할 수 있어요. 카페에서 다인용 가구와 동작을 선택하고 각 자리에 파트너를 지정하세요.
- **그림 안내와 모바일 화면** — `?` 키로 13단계 안내를 엽니다. 세로 화면에서는 패널과 미리 보기가 위아래로, 가로 화면에서는 좌우로 표시됩니다. 패널을 연 채로 타임라인을 조작할 수 있습니다. 밝은 테마와 어두운 테마를 지원하며 한국어, 중국어 간체, 일본어, 영어를 자동으로 선택합니다.

---

## 🎬 쇼케이스

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/showcase-halo-swap.png" alt="아루가 밴드 아이리의 키보드를 연주하며 미카의 별빛 헤일로를 착용한 장면" /><br />
      <sub><strong>크로스 리그 악기 + 제공자 C 헤일로 교체</strong> · 아루 ← 아이리(밴드) <code>NonWeapon_Keyboard</code> + 미카 헤일로</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/showcase-guide-ko.webp" alt="스크린샷과 화살표가 포함된 13단계 사용 안내" /><br />
      <sub><strong>도해 사용 안내 (<code>?</code>)</strong> · 단계 제목을 누르면 해당 부분이 확대됩니다. 3~6쪽에서 스토리 배역, 카메라 전환, 합동 승리와 동작 조합을 확인하세요.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/showcase-duo-victory.png" alt="드레스 히나와 드레스 아코 합동 승리 및 1:1 투명 뷰파인더" /><br />
      <sub><strong>합동 승리 + 자동 1:1 원본 뷰파인더</strong> · 히나(드레스) &amp; 아코(드레스) · 투명 내보내기</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/showcase-dark-ja.png" alt="Studio 다크 테마, 소프트 조명 및 다국어 인터페이스" /><br />
      <sub><strong>Studio 다크 + 소프트 조명 + 4개 국어 UI</strong> · 한 / 中 / 日 / EN 원클릭 전환</sub>
    </td>
  </tr>
</table>

<div align="center">
  <img src="docs/media/demo-duo-transparent.gif" alt="실제 내보낸 아루와 무츠키 합동 승리 투명 GIF" width="320" /><br />
  <sub><strong>실제 프레임 정밀 투명 GIF 결과물</strong> · 아루 &amp; 무츠키 합동 승리 (25% 외곽선, 헤일로 테두리 제거, 깔끔한 투명 매트)</sub>
</div>

---

## 🚀 빠른 시작

```bash
npm install
npm run dev
```

브라우저에서 **`http://localhost:5173`** 에 접속하면 바로 시작됩니다. 단축키: `/` 검색 포커스 · `Space` 재생/일시정지 · `←` / `→` 1프레임 이동 · 좌클릭 회전 · 우클릭 이동 · 스크롤 줌.

`npm test`로 오프라인 테스트를 실행하고 `npm run test:coverage`로 V8 커버리지를 확인할 수 있습니다. 외부 자료가 없으면 일본 서버 EX와 원본 모델 의상 테스트는 건너뛴 것으로 표시됩니다. 일본 서버 EX 통합 테스트를 실행하려면 배포 주소를 `JP_EX_FIXTURE_BASE`에 지정하거나 로컬 자료 경로를 `JP_EX_FIXTURE_DIR`에 지정하세요. [테스트 자료와 제작 도구](docs/jp-ex-development.md)

---

## 🪑 카페 가구 팩 & ☁️ Hugging Face Spaces 배포

- **가구 팩 규격:** [tools/README-furniture-extract.md](tools/README-furniture-extract.md)
- `npm run build:published`로 빌드한 다음 Hugging Face에 로그인하고 `python scripts/publish-space.py dist`를 실행해 배포합니다. 정적 사이트에서 공식 16종 `.joint.br` 합동 승리를 사용하려면 **「합동 → 오프라인 파일 / 프록시」** 에 파일을 드롭하거나 동봉된 [deploy/cloudflare-worker.js](deploy/cloudflare-worker.js) URL을 입력하세요.

---

## 🙏 크레딧 & 면책 조항

- **3D 모델 소스:** [`bluearchive.wiki`](https://bluearchive.wiki/wiki/Models), [`lihaohong6/BlueArchiveModels`](https://github.com/lihaohong6/BlueArchiveModels), [`lihaohong6/MirahezeDevScripts`](https://github.com/lihaohong6/MirahezeDevScripts)
- **합동 승리·애니메이션 조사 참고:** [`dxsworks/SD_archive`](https://github.com/dxsworks/SD_archive)

> **면책 조항:** 본 프로젝트는 비공식·비영리 팬 메이드 웹 도구이며 NEXON Games 및 Yostar와 관련이 없습니다. 본 저장소에는 게임 모델 바이너리가 전혀 포함되어 있지 않습니다.

## 📄 라이선스

[MIT License](LICENSE)
