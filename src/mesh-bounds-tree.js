import { MeshBVH } from 'three-mesh-bvh';

// GLTFLoader can give meshes with different vertex positions the same index
// accessor. A direct BVH reorders those indices and invalidates sibling trees.
export function meshBoundsTree(geometry) {
  return (geometry.boundsTree ||= new MeshBVH(geometry, { indirect: true }));
}
