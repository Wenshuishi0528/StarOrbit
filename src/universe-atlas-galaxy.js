import * as THREE from 'three';
import { GALACTIC_BASIS } from './universe-atlas-data.js';
import { lazyData } from './lazy-data.js';

const andromedaMaps = lazyData(
  async () => {
    const [fuv, dust] = await Promise.all([
      import('../assets/universe/m31-fuv.json', { with: { type: 'json' } }),
      import('../assets/universe/m31-dust.json', { with: { type: 'json' } }),
    ]);
    const uv = atob(fuv.default.pixels),
      ir = atob(dust.default.pixels);
    const pixels = new Uint8Array(uv.length * 2);
    for (let i = 0; i < uv.length; i++) {
      pixels[2 * i] = uv.charCodeAt(i);
      pixels[2 * i + 1] = ir.charCodeAt(i);
    }
    return { size: fuv.default.size, pixels };
  },
  { label: 'M31 GALEX / WISE' }
);

export function galaxyAxes(galaxy) {
  if (galaxy.id === 'galaxy:mw') return GALACTIC_BASIS.map((v) => new THREE.Vector3(...v));
  // Major-axis position angle, measured on the sky from north towards east.
  // M31 has a separately measured disk orientation and a near western side.
  const ra = THREE.MathUtils.degToRad(galaxy.ra),
    dec = THREE.MathUtils.degToRad(galaxy.dec);
  const east = new THREE.Vector3(-Math.sin(ra), Math.cos(ra), 0);
  const north = new THREE.Vector3(
    -Math.sin(dec) * Math.cos(ra),
    -Math.sin(dec) * Math.sin(ra),
    Math.cos(dec)
  );
  const radial = new THREE.Vector3(...galaxy.position).normalize();
  const angle = THREE.MathUtils.degToRad(galaxy.diskPA ?? galaxy.pa);
  const major = north
    .clone()
    .multiplyScalar(Math.cos(angle))
    .addScaledVector(east, Math.sin(angle));
  const minor = north
    .clone()
    .multiplyScalar(-Math.sin(angle))
    .addScaledVector(east, Math.cos(angle));
  const cosInclination =
    galaxy.diskInclination === undefined
      ? galaxy.shape === 'elliptical'
        ? 1
        : galaxy.ratio
      : Math.cos(THREE.MathUtils.degToRad(galaxy.diskInclination));
  minor
    .multiplyScalar(cosInclination)
    .addScaledVector(radial, Math.sqrt(1 - cosInclination * cosInclination));
  return [major, minor, new THREE.Vector3().crossVectors(major, minor)];
}

// A small, repeatable band-limited noise tile modulates luminosity and dust.
// Stored on the GPU once; no remote photographic assets or per-frame synthesis.
export function createGalaxyNoise() {
  const n = 128,
    data = new Uint8Array(n * n);
  let seed = 48271;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const map = new THREE.DataTexture(data, n, n, THREE.RedFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

const vertex = `uniform mat3 basis;
uniform vec3 localEye, bounds;
varying vec3 surface;
void main(){
  surface=position*bounds;
  vec3 view=mat3(viewMatrix)*basis*(surface-localEye);
  gl_Position=projectionMatrix*vec4(view,1.);gl_Position.z=0.;
}`;
const fragment = `uniform vec3 localEye,bounds;
uniform sampler2D cloud;
uniform float opacity,seed,shape,flattening;
uniform int samples;
#ifdef ANDROMEDA
  uniform sampler2D observation;
  uniform bool hasMap;
#endif
varying vec3 surface;
float gaussian(float t){return exp(-t*t);}
// Average a symmetric exponential slab over the integration step. A thin
// stellar sheet must not break into stripes between successive point samples.
float slab(float h,float halfStep,float scale){
  if(halfStep<scale*.05)return exp(-abs(h)/scale);
  float h0=h-halfStep,h1=h+halfStep;
  return scale/(2.*halfStep)*(sign(h1)*(1.-exp(-abs(h1)/scale))
                             -sign(h0)*(1.-exp(-abs(h0)/scale)));
}
void main(){
  vec3 ray=normalize(surface-localEye);
  // Intersect an ellipsoid enclosing this galaxy. The ray and all optical
  // lengths below are measured locally in units of its optical radius.
  // Anchor at the proxy surface so the discriminant retains precision when a
  // distant galaxy is inspected with a narrow field of view.
  vec3 o=surface/bounds, dr=ray/bounds;
  float a=dot(dr,dr),b=dot(o,dr),c=dot(o,o)-1.;
  float disc=b*b-a*c;
  if(disc<=0.)discard;
  float root=sqrt(disc),entry=max(-distance(surface,localEye),(-b-root)/a),end=(-b+root)/a;
  if(end<=entry)discard;
  float dt=(end-entry)/float(samples);
  vec3 radiance=vec3(0.),through=vec3(1.),nuclearTransmission=vec3(1.);
  float centerDepth=dot(-surface,ray);
  #ifdef ANDROMEDA
    // The observed map is a column projected onto the disk. Integrate its
    // finest features at the mid-plane; keep true volumetric lines of sight
    // as the observer reaches the plane and can see along it.
    float faceWeight=smoothstep(.035,.13,abs(ray.z));
    vec2 faceFlux=vec2(0.);
    if(hasMap && faceWeight>0.){
      vec2 xy=surface.xy-ray.xy*(surface.z/ray.z);
      faceFlux=texture2D(observation,xy*.5+.5).rg;
    }
  #endif
  vec2 offset=vec2(seed*.17,seed*.39);
  for(int i=0;i<36;i++){
    if(i>=samples)break;
    vec3 p=surface+ray*(entry+(float(i)+.5)*dt);
    float r=length(p.xy);
    if(shape>2.5){
      float u=length(p/vec3(1.,flattening,.68));
      float lum=2.8*exp(-6.7*pow(max(.001,u),.8))*(1.-smoothstep(.72,1.,u));
      radiance+=dt*lum*mix(vec3(1.,.44,.17),vec3(.80,.65,.53),smoothstep(0.,.7,u));
      continue;
    }
    vec2 uv=p.xy+offset;
    float large=texture2D(cloud,uv*.041).r-.5;
    float mid=texture2D(cloud,uv*.162+vec2(.32,.71)).r-.5;
    float fine=texture2D(cloud,uv*.57+vec2(.21,.34)).r-.5;
    float grain=texture2D(cloud,uv*1.82+vec2(.61,.27)).r-.5;
    float n=.54*large+.32*mid+.14*fine;
    float angle=atan(p.y,p.x);
    float winding=2.95*log(.16+r);
    float wave=2.*(angle-winding+seed)+.45*sin(3.*angle+5.*r)+.92*large;
    float primary=.5+.5*cos(wave);
    float branch=.5+.5*cos(2.*wave+1.3+4.*r+.6*sin(angle+2.*r)+2.2*n);
    float arm=smoothstep(.23,.99,primary);
    if(shape<.5)arm=max(arm*.93,branch*branch*.63);
    #ifdef FLOCCULENT
      arm=mix(arm,max(branch,.35+1.8*n),.5);
    #endif
    float centre=1.-smoothstep(.05,.30,r);
    float taper=1.-smoothstep(.62,1.03,r+.090*large+.03*mid);
    float warp=.014*r*r*sin(angle+seed);
    #ifdef ANDROMEDA
      warp=0.;
    #endif
    float height=abs(p.z-warp);
    float disk=exp(-2.45*r)*taper;
    float thick=exp(-height/(.043+.021*r));
    float thin=exp(-height/(.012+.007*r));
    float clusters=clamp(.49+1.85*n,.09,1.2);
    float armMix=(.04+.96*arm*arm)*(1.-centre);
    float spine=.5+.5*cos(wave+.72+2.*n);
    float lane=pow(spine,8.)*(1.-centre);
    #ifdef ANDROMEDA
      // An off-centre ring near 10 kpc dominates the star-forming disk.
      float rr=length(p.xy-vec2(.032,-.018))+.018*large;
      float ring=gaussian((rr-.50)/.068)+.40*gaussian((rr-.75)/.068);
      armMix=(.22*armMix+.89*ring)*(1.-centre);
      lane=.24*lane+.66*gaussian((rr-.44)/.040)+.32*gaussian((rr-.68)/.041);
    #endif
    bool irregular=shape>1.5;
    if(irregular){
      disk*=clamp(.76+1.22*large+.48*sin(5.*p.x+3.*p.y),.12,1.55);
      armMix=clamp(.42+2.5*n,.03,1.3);lane*=.25;
    }
    float bulgeR=length(p/vec3(shape<.5?.27:.20,shape<.5?.115:.17,.113));
    float bulge=3.7*exp(-2.45*bulgeR)*(1.-smoothstep(.15,.25,height));
    if(irregular)bulge*=.12;
    #ifdef MAGELLANIC_BAR
      bulge+=1.65*exp(-length((p-vec3(.10,-.05,0.))/vec3(.32,.077,.050))*1.7);
    #endif
    vec3 oldStars=mix(vec3(1.,.58,.29),vec3(.36,.47,.72),smoothstep(.12,.80,r));
    vec3 light=1.35*disk*thick*(.51+.55*arm)*(.96+.69*n)*oldStars;
    // A diffuse blue stellar population and a patchy, younger component.
    // The finest knots are restricted to luminous parts of the young disk.
    float associations=armMix*clusters;
    float knots=smoothstep(.23,.46,mid*.68+fine*.68+large*.20);
    if(shape<1.5){
      float ridge=pow(.5+.5*cos(wave-.33+2.7*mid+.8*fine),6.);
      associations+=.38*ridge*(1.-centre)*clusters;
      if(shape<.5){
        float secondary=pow(.5+.5*cos(wave+2.75+.45*sin(2.*angle-3.*r)+1.1*mid),4.);
        associations+=.60*secondary*clusters*smoothstep(.17,.46,r);
      }
    }
    float dust=disk*thin*(1.4+11.*lane)*clamp(1.+3.2*n,.12,2.1);
    #ifdef ANDROMEDA
      if(hasMap){
        vec2 survey=faceFlux;
        if(faceWeight<1.)survey=mix(texture2D(observation,p.xy*.5+.5).rg,faceFlux,faceWeight);
        float uvFlux=survey.r;
        // Use the deprojected, display-stretched UV map only for the young
        // population. An old UV-bright bulge is modelled separately.
        associations=3.4*pow(uvFlux,2.35)*smoothstep(.075,.22,r)*(.90+.50*n);
        knots=smoothstep(.50,.88,uvFlux)*(.5+.8*max(0.,fine));
        // W3 traces emitting dust, with stellar continuum towards the centre.
        // Use only relative contrast outside the bulge to shape extinction.
        float column=smoothstep(.16,.85,survey.g)*smoothstep(.10,.24,r);
        float dustLayer=slab(p.z,abs(ray.z)*dt*.5,.0045);
        dust=dustLayer*taper*(.18*disk+9.*column*(.93+.42*n));
        thin=2.5*slab(p.z,abs(ray.z)*dt*.5,.0058);
      }
    #endif
    associations*=.96+.55*fine+.38*grain;
    light+=disk*thin*(19.*associations*vec3(.18,.45,1.)
                      +12.*associations*knots*vec3(.84,.19,.38));
    light+=bulge*vec3(1.,.63,.35);
    vec3 extinction=exp(-dt*dust*vec3(6.2,11.5,18.5));
    radiance+=through*light*dt*sqrt(extinction);
    float toNucleus=clamp((centerDepth-entry)/dt-float(i),0.,1.);
    if(toNucleus>0.)nuclearTransmission=through*mix(vec3(1.),extinction,toNucleus);
    through*=extinction;
  }
  // Integrate the compact central cusp analytically. A thin nucleus must
  // survive an edge-on ray without requiring hundreds of volume samples.
  vec3 q=surface/vec3(.054,.043,.045), v=ray/vec3(.054,.043,.045);
  float nearest=clamp(-dot(q,v)/dot(v,v),entry,end);
  float impact=length(q+nearest*v);
  float nucleus=(shape>1.5?.17:1.35)*exp(-impact*1.65);
  radiance+=nucleus*vec3(1.,.86,.67)*nuclearTransmission;
  // Bounded exposure preserves the warm bulge and the faint outer disk even
  // when seen edge-on. RGB holds emitted light, not a count of point sprites.
  // A shared shoulder preserves chroma, including in overlapping bright arms.
  float peak=max(radiance.r,max(radiance.g,radiance.b));
  vec3 mapped=radiance*(3.95/(1.+3.95*peak));
  mapped*=opacity;
  if(max(max(mapped.r,mapped.g),mapped.b)<.00015)discard;
  // Accumulated light and transmitted background are distinct quantities.
  float transmission=dot(through,vec3(.2126,.7152,.0722));
  gl_FragColor=vec4(mapped,opacity*(1.-transmission));
  #include <colorspace_fragment>
}`;

export function createGalaxyVolume(galaxy, index, noise, invalidate = () => {}) {
  const axes = galaxyAxes(galaxy);
  const basis = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeBasis(...axes));
  const inverse = basis.clone().transpose();
  const ellipsoid = galaxy.shape === 'elliptical';
  const u = {
    basis: { value: basis },
    localEye: { value: new THREE.Vector3() },
    bounds: { value: new THREE.Vector3(1.05, 1.05, ellipsoid ? 0.79 : 0.26) },
    cloud: { value: noise },
    opacity: { value: 1 },
    seed: { value: index * 0.82 + 0.37 },
    shape: { value: { barred: 0, spiral: 1, irregular: 2, elliptical: 3 }[galaxy.shape] },
    flattening: { value: galaxy.ratio || 1 },
    samples: { value: 24 },
  };
  const observed = galaxy.id === 'galaxy:m31';
  if (observed) {
    u.observation = { value: null };
    u.hasMap = { value: false };
  }
  const material = new THREE.ShaderMaterial({
    uniforms: u,
    defines: {
      ...(galaxy.id === 'galaxy:m31' ? { ANDROMEDA: 1 } : {}),
      ...(galaxy.id === 'galaxy:m33' ? { FLOCCULENT: 1 } : {}),
      ...(galaxy.id === 'galaxy:lmc' ? { MAGELLANIC_BAR: 1 } : {}),
    },
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: THREE.BackSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
  if (observed) material.addEventListener('dispose', () => u.observation.value?.dispose());
  mesh.frustumCulled = false;
  mesh.userData.place = (eye, opacity, projectedRadius) => {
    mesh.visible = opacity > 0.001;
    if (!mesh.visible) return;
    if (observed && projectedRadius > 10 && !u.hasMap.value) {
      const map = andromedaMaps.get();
      if (map) {
        const texture = new THREE.DataTexture(map.pixels, map.size, map.size, THREE.RGFormat);
        texture.magFilter = THREE.LinearFilter;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.generateMipmaps = true;
        texture.needsUpdate = true;
        u.observation.value = texture;
        u.hasMap.value = true;
        invalidate();
      }
    }
    u.localEye.value
      .set(eye.x - galaxy.position[0], eye.y - galaxy.position[1], eye.z - galaxy.position[2])
      .divideScalar(galaxy.radiusLy)
      .applyMatrix3(inverse);
    u.opacity.value = opacity;
    u.samples.value = projectedRadius > 100 ? 36 : projectedRadius > 24 ? 24 : 12;
  };
  return mesh;
}

// The galaxy density is static. Cache its projection separately from stars,
// picked objects and UI, so a paused camera costs one small textured quad.
export function createGalaxyPass() {
  const scene = new THREE.Scene(),
    composition = new THREE.Scene();
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 2);
  quadCamera.position.z = 1;
  const target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, stencilBuffer: false });
  target.texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({
    map: target.texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    toneMapped: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  composition.add(quad);
  const lastEye = new THREE.Vector3(Infinity, Infinity, Infinity),
    lastRotation = new THREE.Quaternion();
  const clearColor = new THREE.Color();
  let lastFov = NaN,
    lastWidth = 0,
    lastHeight = 0,
    lastFade = NaN,
    lastMilky = null,
    lastMove = -Infinity;
  let canvas = null;
  const invalidate = () => {
    lastFov = NaN;
  };
  function render(renderer, camera, eye, frame) {
    if (!scene.children.some((node) => node.visible)) return;
    if (!renderer.isWebGLRenderer) {
      renderer.render(scene, camera);
      return;
    }
    if (canvas !== renderer.domElement) {
      canvas?.removeEventListener('webglcontextrestored', invalidate);
      canvas = renderer.domElement;
      canvas.addEventListener('webglcontextrestored', invalidate);
      invalidate();
    }
    const { width, height, fov, opacity = 1, milky } = frame;
    const now = performance.now();
    const changed =
      eye.distanceTo(lastEye) > Math.max(1e-8, ((frame.distanceLy * fov) / height) * 0.001) ||
      1 - Math.abs(lastRotation.dot(camera.quaternion)) >
        Math.max(1e-15, ((fov / height) * 0.001) ** 2) ||
      fov !== lastFov ||
      width !== lastWidth ||
      height !== lastHeight ||
      opacity !== lastFade ||
      milky !== lastMilky;
    if (changed) lastMove = now;
    const maxEdge = now - lastMove < 130 ? 600 : 1000;
    const factor = Math.min(frame.pixelRatio || 1, maxEdge / Math.max(width, height));
    const textureWidth = Math.max(1, Math.round(width * factor)),
      textureHeight = Math.max(1, Math.round(height * factor));
    if (changed || target.width !== textureWidth || target.height !== textureHeight) {
      lastEye.copy(eye);
      lastRotation.copy(camera.quaternion);
      lastFov = fov;
      lastWidth = width;
      lastHeight = height;
      lastFade = opacity;
      lastMilky = milky;
      target.setSize(textureWidth, textureHeight);
      const previous = renderer.getRenderTarget(),
        previousCubeFace = renderer.getActiveCubeFace(),
        previousMip = renderer.getActiveMipmapLevel(),
        clearAlpha = renderer.getClearAlpha();
      renderer.getClearColor(clearColor);
      try {
        renderer.setRenderTarget(target);
        renderer.setClearColor(0x000000, 0);
        renderer.clear();
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(previous, previousCubeFace, previousMip);
        renderer.setClearColor(clearColor, clearAlpha);
      }
    }
    renderer.render(composition, quadCamera);
  }
  return {
    scene,
    render,
    invalidate,
    dispose() {
      canvas?.removeEventListener('webglcontextrestored', invalidate);
      for (const node of scene.children) {
        node.geometry.dispose();
        node.material.dispose();
      }
      scene.clear();
      quad.geometry.dispose();
      material.dispose();
      target.dispose();
      composition.clear();
    },
  };
}
