import {useEffect, useState} from 'react';

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
const split = text=>segmenter ? Array.from(segmenter.segment(text),item=>item.segment) : Array.from(text);
const durationLimits = [1200, 1550, 2100];

export function useReviewReveal(id, sections, restored = false) {
  const [progress, setProgress] = useState(()=>restored ? {id,step:sections.length,count:0} : null);
  const current = progress?.id===id ? progress : null;
  const step = current?.step ?? 0;
  const count = current?.count ?? 0;
  const activeItems = sections[step]?.map(split);
  const total = activeItems?.reduce((length,item)=>length+item.length,0);

  useEffect(()=>{
    if (!id || total===undefined) return;
    if (!total || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setProgress({id,step:step+1,count:0});
      return;
    }
    const duration = Math.min(durationLimits[step], Math.max(250,total*12));
    const started = performance.now();
    let frame;
    let previous = -1;
    function type(now) {
      const visible = Math.min(total,Math.floor((now-started)*total/duration));
      if (visible===total) {
        setProgress({id,step:step+1,count:0});
        return;
      }
      if (visible!==previous) {
        previous = visible;
        setProgress({id,step,count:visible});
      }
      frame = requestAnimationFrame(type);
    }
    frame = requestAnimationFrame(type);
    return ()=>cancelAnimationFrame(frame);
  },[id,step,total]);

  let left = count;
  return {
    step,
    visible:sections.map((section,index)=>{
      if (index<step) return section;
      if (index>step || !activeItems) return [];
      return activeItems.map(characters=>{
        const text = characters.slice(0,Math.max(0,left)).join('');
        left -= characters.length;
        return text;
      });
    }),
  };
}
