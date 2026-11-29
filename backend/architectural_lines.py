"""Editable architecture expressed as planar paths for drawings and CAD exchange."""
import math


def room_dimensions(room, scale):
    points = room["polygon"]
    edges = [(b[0]-a[0],b[1]-a[1]) for a,b in zip(points,points[1:]+points[:1])]
    dx,dy = max(edges, key=lambda edge: math.hypot(*edge))
    length = math.hypot(dx,dy)
    u,v = dx/length,dy/length
    along = [p[0]*u+p[1]*v for p in points]
    across = [p[1]*u-p[0]*v for p in points]
    return sorted(((max(along)-min(along))*scale,(max(across)-min(across))*scale),reverse=True)


def architecture_paths(level):
    architecture=level["architecture"]
    for r in architecture["rooms"]:
        yield "LOCAUX", [*r["polygon"],r["polygon"][0]]
    for kind in ("doors","windows","furniture"):
        for o in architecture.get(kind,[]):
            width=o["width"]; half=width/2
            if kind=="doors":
                sign = 1 if o.get("swing_side") == "right" else -1
                if o.get("swing_side") == "unknown":
                    paths = [[(-half,0),(half,0)]]
                else:
                    paths = [[(-half,0),(-half,sign*width)], [(-half+width*math.sin(i*math.pi/24),sign*width*math.cos(i*math.pi/24)) for i in range(13)]]
            else:
                depth=o.get("depth",.14)/2
                paths=[[(-half,-depth),(half,-depth),(half,depth),(-half,depth),(-half,-depth)]]
                if kind=="windows" or o.get("kind") in ("bed","sofa","chair","desk","storage"):
                    y=0 if kind=="windows" else -depth*.45
                    paths.append([(-half,y),(half,y)])
                if o.get("kind")=="sanitary":
                    paths.append([(half*.7*math.cos(i*math.pi/12),depth*.7*math.sin(i*math.pi/12)) for i in range(25)])
            angle=math.radians(o["rotation_deg"]); c,s=math.cos(angle),math.sin(angle)
            x,y,z=o["position"]
            for path in paths:
                yield {"doors":"PORTES","windows":"FENETRES","furniture":"MOBILIER"}[kind], [(x+c*u-s*v,y+s*u+c*v,z) for u,v in path]
