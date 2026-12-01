import { VIEW_UNITS_PER_METRE } from './missions.js';

export function isSolarCellMaterial(name = '') {
  return /^(?:Solar_blue_display_only|.+_solar_blue)$/i.test(name);
}

// Display-scale cell and conductor geometry, measured in the mesh's local XY
// plane in metres. Integrate the periodic bands over each pixel's footprint.
// Under minification each band tends to its area fraction instead of aliasing.
const solarDetailGLSL = `varying vec3 cellSurface;
float bandIntegral(float x,float width){return floor(x)*width+min(fract(x),width);}
float cellBand(float x,float pixel,float width){
  pixel=max(pixel,.001);float a=x+.5*width;
  float filtered=(bandIntegral(a+.5*pixel,width)-bandIntegral(a-.5*pixel,width))/pixel;
  return mix(clamp(filtered,0.,1.),width,smoothstep(.45,1.05,pixel));
}
vec3 cellColour(vec3 base){
  vec2 cell=cellSurface.xy/vec2(.16,.24),pixel=fwidth(cell);
  float gapX=cellBand(cell.x,pixel.x,.065),gapY=cellBand(cell.y,pixel.y,.065);
  float seams=1.-(1.-gapX)*(1.-gapY);
  float railX=cellBand(cell.x/4.,pixel.x/4.,.032),railY=cellBand(cell.y/4.,pixel.y/4.,.028);
  float rails=1.-(1.-railX)*(1.-railY),fingers=cellBand(cell.x*3.,pixel.x*3.,.035);
  float shoulder=(1.-smoothstep(.18,.70,pixel.y))*(.5+.5*cos(6.2831853*cell.y));
  vec3 cells=base*(1.-.52*seams-.07*shoulder);
  return mix(cells,mix(base,vec3(.17,.23,.31),.62),clamp(rails+.15*fingers,0.,1.));
}`;

export function solarCellShader(shader) {
  shader.vertexShader =
    'varying vec3 cellSurface;\n' +
    shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>\n cellSurface=vec3(position.xy*vec2(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz))/${VIEW_UNITS_PER_METRE.toFixed(1)},normal.z);`
    );
  shader.fragmentShader = solarDetailGLSL + '\n' + shader.fragmentShader;
}

function illuminateCells(shader) {
  solarCellShader(shader);
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <color_fragment>',
    '#include <color_fragment>\n if(gl_FrontFacing && cellSurface.z>.95) diffuseColor.rgb=cellColour(diffuseColor.rgb);'
  );
}

// The optical finish follows each panel's local material face as its wing turns.
export function applySolarCellSurface(material) {
  if (!isSolarCellMaterial(material.name) || material.onBeforeCompile === illuminateCells) return;
  material.onBeforeCompile = illuminateCells;
  material.customProgramCacheKey = () => 'station-solar-cells-v1';
}
