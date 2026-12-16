import {
  AddEquation,
  AlwaysDepth,
  BackSide,
  EqualDepth,
  GreaterDepth,
  GreaterEqualDepth,
  LessDepth,
  LessEqualDepth,
  MaxEquation,
  MinEquation,
  NeverDepth,
  NotEqualDepth,
  ReverseSubtractEquation,
  SubtractEquation,
  DstAlphaFactor,
  DstColorFactor,
  FrontSide,
  OneMinusDstAlphaFactor,
  OneMinusDstColorFactor,
  OneMinusSrcColorFactor,
  SrcColorFactor,
  ZeroFactor,
  type BlendingDstFactor,
  CustomBlending,
  DoubleSide,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SrcAlphaFactor,
  SrcAlphaSaturateFactor,
  type MaterialParameters,
} from 'three'

export interface UnityRenderState {
  cull?: number
  depthWrite?: boolean
  depthTest?: number
  blendOp?: number
  blendOpAlpha?: number
  sourceBlendAlpha?: number
  destBlendAlpha?: number
  renderQueue?: number
  sourceBlend: number
  destBlend: number
}

const depthFunctions = [
  AlwaysDepth,
  NeverDepth,
  LessDepth,
  EqualDepth,
  LessEqualDepth,
  GreaterDepth,
  NotEqualDepth,
  GreaterEqualDepth,
  AlwaysDepth,
]
const blendEquations = [AddEquation, SubtractEquation, ReverseSubtractEquation, MinEquation, MaxEquation]
const factors: Record<number, BlendingDstFactor> = {
  0: ZeroFactor,
  1: OneFactor,
  2: DstColorFactor,
  3: SrcColorFactor,
  4: OneMinusDstColorFactor,
  5: SrcAlphaFactor,
  6: OneMinusSrcColorFactor,
  7: DstAlphaFactor,
  8: OneMinusDstAlphaFactor,
  10: OneMinusSrcAlphaFactor,
}

export function unityPassState(source: UnityRenderState): MaterialParameters {
  return {
    transparent: (source.renderQueue ?? 3000) > 2500,
    depthWrite: source.depthWrite ?? false,
    depthTest: source.depthTest !== 0,
    depthFunc: depthFunctions[source.depthTest ?? 4] ?? LessEqualDepth,
    blendEquation: blendEquations[source.blendOp ?? 0] ?? AddEquation,
    side: source.cull === 1 ? BackSide : source.cull === 2 ? FrontSide : DoubleSide,
    forceSinglePass: true,
    blending: CustomBlending,
    blendSrc:
      source.sourceBlend === 9
        ? SrcAlphaSaturateFactor
        : (factors[source.sourceBlend] ?? SrcAlphaFactor),
    blendSrcAlpha:
      source.sourceBlendAlpha === undefined
        ? null
        : source.sourceBlendAlpha === 9
          ? SrcAlphaSaturateFactor
          : (factors[source.sourceBlendAlpha] ?? SrcAlphaFactor),
    blendDstAlpha:
      source.destBlendAlpha === undefined
        ? null
        : (factors[source.destBlendAlpha] ?? OneMinusSrcAlphaFactor),
    blendEquationAlpha:
      source.blendOpAlpha === undefined
        ? null
        : (blendEquations[source.blendOpAlpha] ?? AddEquation),
    blendDst: factors[source.destBlend] ?? OneMinusSrcAlphaFactor,
  }
}
