<div align="center">

<img src="public/halo.svg" width="56" alt="">

# Kivotos Rig Studio

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · **한국어**

브라우저에서 블루 아카이브 학생의 모션을 바꾸고 카메라를 조절해 투명 GIF를 만들어 보세요.

**[스튜디오 열기](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html)**　·　[배역 바꾸기](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html?library=recast)　·　[Android](https://github.com/KivotosRigStudio/android)　·　[오류 제보](https://github.com/KivotosRigStudio/web/issues)

[![캐릭터 미리 보기와 모션 선택 패널 및 타임라인](docs/media/hero-light.png)](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html)

</div>

## 첫 번째 반복 GIF 만들기

1. **캐릭터 A**에서 무대에 등장할 학생을 고르고 **모션 B**에서 동작을 빌려올 학생을 고릅니다. 좋아하는 학생에게 키보드 연주 모션을 적용해 보세요.
2. 스페이스바로 일시 정지한 뒤 B는 그대로 두고 A만 바꾸면 같은 자세를 비교할 수 있습니다. 다른 학생의 헤일로를 쓰려면 조정 패널에서 C를 선택하세요.
3. 왼쪽 버튼으로 드래그하면 회전하고 오른쪽 버튼으로 드래그하면 이동합니다. 휠로 확대하거나 축소한 뒤 타임라인을 움직여 손과 소품이 화면 안에 들어오는지 확인하세요.
4. 내보내기에서 3초 구간을 정하고 정사각형 화면과 투명 배경을 선택합니다. 짧은 반복 영상은 GIF, 편집용은 PNG 시퀀스, 동영상은 WebM 또는 MP4를 선택하세요.

`?`로 그림 가이드를 열고 `/`로 검색할 수 있습니다. `←`와 `→`로 한 프레임씩 이동합니다.

## 다른 장면도 만들어 보기

- **EX 스킬** · 현재 학생으로 B의 컷인을 재생하고 전투 모션까지 이어서 편집할 수 있습니다.
- **배역과 합동 승리** · [배역 탭](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html?library=recast)에서 스토리 출연자와 배경을 바꿉니다. 합동 승리 연출에서는 위치를 유지하며 한 명씩 교체할 수 있습니다.
- **카페** · 가구를 선택하고 각 자리에 학생을 배정합니다. 로컬 GLB나 ZIP 파일도 불러올 수 있습니다.

<details>
<summary>스크린샷과 투명 GIF 보기</summary>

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

</details>

## 로컬 실행

WebGL 2를 지원하는 브라우저가 필요합니다. 모델을 처음 불러올 때는 인터넷 연결이 필요합니다. 개발 환경은 Node.js 22.13 이상과 npm을 권장합니다.

```sh
git clone https://github.com/KivotosRigStudio/web.git
cd web
npm ci
npm run dev
```

Vite가 출력한 주소를 여세요. 테스트는 `npm test`, 빌드는 `npm run build`로 실행합니다. 외부 리소스가 필요한 테스트는 건너뛸 수 있습니다.

[EX](docs/jp-ex-development.md) · [Café](docs/cafe-development.md) · [Recast](docs/recast-development.md) · [Furniture packs](tools/README-furniture-extract.md)

<details>
<summary>개발 자료와 배포</summary>

## 🪑 카페 가구 팩 & ☁️ Hugging Face Spaces 배포

- **가구 팩 규격:** [tools/README-furniture-extract.md](tools/README-furniture-extract.md)
자신의 Space에 배포하려면 먼저 [배포 스크립트](scripts/publish-space.py)의 `REPO`를 본인 소유의 Space로 변경하세요.

- `npm run build:published`로 빌드한 다음 Hugging Face에 로그인하고 `python scripts/publish-space.py dist`를 실행해 배포합니다. 정적 사이트에서 공식 16종 `.joint.br` 합동 승리를 사용하려면 **「합동 → 오프라인 파일 / 프록시」** 에 파일을 드롭하거나 동봉된 [deploy/cloudflare-worker.js](deploy/cloudflare-worker.js) URL을 입력하세요.

</details>

## 개발 참여

[Issue](https://github.com/KivotosRigStudio/web/issues/new)에 기기, 브라우저, A와 B의 학생 이름, 모션 이름, 문제가 발생하는 시점을 적어 주세요. [PR](https://github.com/KivotosRigStudio/web/pulls)도 환영합니다. 게임 리소스나 개인정보는 첨부하지 마세요.

## 🙏 크레딧 & 면책 조항

- **3D 모델 소스:** [`bluearchive.wiki`](https://bluearchive.wiki/wiki/Models), [`lihaohong6/BlueArchiveModels`](https://github.com/lihaohong6/BlueArchiveModels), [`lihaohong6/MirahezeDevScripts`](https://github.com/lihaohong6/MirahezeDevScripts)
- **합동 승리·애니메이션 조사 참고:** [`dxsworks/SD_archive`](https://github.com/dxsworks/SD_archive)

> **면책 조항:** 본 프로젝트는 비공식·비영리 팬 메이드 웹 도구이며 NEXON Games 및 Yostar와 관련이 없습니다. 본 저장소에는 게임 모델 바이너리가 전혀 포함되어 있지 않습니다.

## 📄 라이선스

[MIT License](LICENSE)
