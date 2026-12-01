"""Geometric multilayer insulation and shaped hems for the Tianhe working head."""

import math
from mathutils import Vector

Z=Vector((0,0,1))


def ease(x):
    x=max(0.,min(1.,x))
    return x*x*(3-2*x)


def cover(g,c,angle,index):
    # The on-orbit free end has a continuous drape over the four lobes. Near
    # the mouth the cloth separates to follow four individual dark lock pockets.
    # Continuity over their valleys and the actual side service window matter
    # more to the outline than short segments of tubing would.
    nrad=36
    axial=33
    phase=(.28,1.51,-.84,.78)[index]
    def surface(s,h):
        blend=ease((h-.018)/.26)
        shoulder=ease((h-.78)/.22)
        gap=.022 if index in (1,2) else .009
        half=.345+(.785-gap-.345)*blend
        theta=s*half
        a=angle+theta
        cs,sn=math.cos(theta),math.sin(theta)
        center,rx,ry=1.245,.506,.437
        aa=(cs/rx)**2+(sn/ry)**2
        bb=center*cs/rx**2
        disc=max(0.,bb**2-aa*((center/rx)**2-1))
        rfront=(bb+math.sqrt(disc))/aa
        lobe=(.5+.5*math.cos(theta*4))**.72
        rbody=1.241+.494*lobe-.083*shoulder
        # Gather each panel over the noncircular shoulder and into the smaller
        # rear sensor flange. The offset gathers have different lengths.
        gather=ease((h-.79-.024*math.sin(2*s+phase))/.21)
        rbody=(1-gather)*rbody+gather*(.855+.058*lobe)
        # Broad traversing dents, slanted creases and local edge compression,
        # not equally-spaced rings around the entire tool.
        wave=.018*math.sin(4*s+5*h+phase)+.018*math.sin(7.5*h-3.2*s+2*phase)
        for seed,height,angle_slant in ((-.42,.25,.86),(.33,.69,-.70),(.79,.52,.58)):
            d=(s-seed-angle_slant*(h-height)-.080*math.sin(8*h+phase))
            fade=math.exp(-((h-height-.04*math.cos(phase))/.27)**2)
            wave+=fade*(-.095*math.exp(-(d/.102)**2)+.041*math.exp(-((d-.15)/.14)**2))
        gathered=math.exp(-((h-.77)/.18)**2)
        wave+=gathered*(.075*math.sin(9*s+9*h+phase)+.045*math.sin(13*s-11*h+2*phase))
        d=h-.69+.20*s+.033*math.sin(4*s+phase)
        wave-=.088*math.exp(-(d/.036)**2)*math.exp(-((s+.2)/.8)**2)
        # Moderate edge sag and unequal pinches create folded shoulders.
        wave-=.034*(abs(s)**5)*math.sin(12*h+phase)
        factor=ease(h/.055)*(.78+.22*math.sin(math.pi*h))
        rad=(1-blend)*rfront+blend*rbody+wave*factor+.012
        low=.211+.019*(s*s)+.012*math.sin(3*s+phase)
        high=3.026+.035*math.sin(2.7*s+phase)+.031*math.cos(5*s-phase)
        z=low+(high-low)*h
        # The stereoscopic heads are mounted in an asymmetric service bay.
        # Recess their section of the insulation so both complete entrance
        # pupils see the target along the normal, including on hard dock.
        azimuth=abs(math.atan2(math.sin(a-math.pi),math.cos(a-math.pi)))
        window=ease((.57-azimuth)/.25)*ease((2.32-z)/.25)
        seat=1.077/max(.50,-math.cos(a))
        rad-=window*max(0.,rad-seat)
        return c+Vector((math.cos(a)*rad,math.sin(a)*rad,z))
    rows=[]
    for i in range(axial+1):
        rows.append([g.vertex(surface(-1+2*j/nrad,i/axial)) for j in range(nrad+1)])
    for lo,hi in zip(rows,rows[1:]):
        for j in range(nrad):
            g.face((lo[j],lo[j+1],hi[j+1],hi[j]),"silvercloth",True)
    # Backface and thickness are only needed along exposed cloth boundaries.
    for side in (-1,1):
        seam=[]
        for i in range(axial+1):
            p=surface(side,i/axial)
            v=(p-c);v.z=0;v.normalize()
            seam.append((g.vertex(p),g.vertex(p-v*.040)))
        for a,b in zip(seam,seam[1:]):
            g.face((a[0],b[0],b[1],a[1]),"hem",True)
    for height in (0,1):
        seam=[]
        for j in range(nrad+1):
            p=surface(-1+2*j/nrad,height)
            v=(p-c);v.z=0;v.normalize()
            seam.append((g.vertex(p),g.vertex(p-v*.040+Z*(.016 if height==0 else -.016))))
        for a,b in zip(seam,seam[1:]):
            g.face((a[0],b[0],b[1],a[1]),"hem",True)
    # Low, narrow closing hems drift with the external shroud rather than forming
    # thick black bands round all four bays.
    h=(.30,.49,.61,.39)[index]
    strip=[]
    for j in range(32):
        s=-.97+1.94*j/31
        level=h+.115*s+.03*math.sin(2.6*s+phase)
        q=surface(s,level)
        v=q-c;v.z=0;v.normalize()
        strip.append((g.vertex(q+v*.015),g.vertex(surface(s,level+.010)+v*.015)))
    for a,b in zip(strip,strip[1:]):
        g.face((a[0],b[0],b[1],a[1]),"hem",True)
