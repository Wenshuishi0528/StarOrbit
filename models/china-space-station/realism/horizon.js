import * as T from 'three';

// The camera is small compared with orbital altitude. The background uses
// a single sphere intersection per view ray. It never moves with a pan.
// Cloud texture credit: Solar System Scope / INOVE, CC BY 4.0.
export async function horizon(src) {
  const clouds = await new T.TextureLoader().loadAsync(src);
  clouds.wrapS = clouds.wrapT = T.RepeatWrapping;
  clouds.anisotropy = 4;
  const material = new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: { clouds: { value: clouds } },
    vertexShader: `
      varying vec3 ray;
      void main(){
        ray=position;
        vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*ray,1.);
        gl_Position=p.xyww;
      }`,
    fragmentShader: `
      varying vec3 ray;
      uniform sampler2D clouds;
      float hash(vec2 xy) {
        vec3 p=fract(vec3(xy.xyx)*vec3(.1031,.1030,.0973));
        p+=dot(p,p.yzx+33.33);
        return fract((p.x+p.y)*p.z);
      }
      float noise(vec2 xy) {
        vec2 a=floor(xy),t=fract(xy);
        t=t*t*(3.-2.*t);
        return mix(mix(hash(a),hash(a+vec2(1,0)),t.x),mix(hash(a+vec2(0,1)),hash(a+1.),t.x),t.y);
      }
      float weather(vec2 uv) {
        float field=texture2D(clouds,uv).r;
        vec2 p=uv*1590.;
        float f=0.,s=.45;
        for(int i=0;i<5;i++){
          f+=s*(noise(p)-.5);
          p=mat2(1.7,1.31,-1.31,1.7)*p;
          s*=.58;
        }
        return smoothstep(.19,.89,field+f*(.39+field*.54));
      }
      void main(){
        vec3 d=normalize(ray);
        float ratio=6771./6371., v=-d.z*ratio;
        float h=v*v+1.-ratio*ratio;
        vec3 space=vec3(.001,.0018,.004);
        if(h<=0.||v<=0.){
          float glow=exp(-abs(v-.3599)*207.);
          gl_FragColor=vec4(space+glow*vec3(.17,.42,.78),1.);
        }else{
          vec3 normal=d*(v-sqrt(h))+vec3(0.,0.,ratio);
          vec2 uv=vec2(.26,.64)+mat2(1.16,.1,-.17,1.53)*normal.xy;
          float ice=weather(uv);
          float shadow=weather(uv+vec2(.00042,-.00027));
          float mu=clamp(dot(normal,-d),0.,1.);
          vec3 sea=vec3(.002,.026,.111)*(.70+.45*mu);
          sea*=1.-.48*shadow;
          vec3 c=mix(sea,vec3(.62,.73,.91)*(.68+.32*ice),.83*ice);
          c=mix(c,vec3(.105,.32,.74),pow(1.-mu,2.25));
          c+=vec3(.066,.10,.11)*exp(-mu*13.);
          gl_FragColor=vec4(c,1.);
        }
        #include <colorspace_fragment>
      }`,
  });
  const dome = new T.Mesh(new T.SphereGeometry(1, 48, 32), material);
  dome.frustumCulled = false;
  dome.renderOrder = -100;
  return dome;
}
