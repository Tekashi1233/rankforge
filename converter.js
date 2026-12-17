/* RankForge converter: Image Converter + PDF to JPG. All client-side. */
(function(){
"use strict";
var PDFJS="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
var PDFWORKER="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
var JSZIP="https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js";
function fmt(n){if(n<1024)return Math.round(n)+" B";if(n<1048576)return (n/1024).toFixed(1).replace(/\.0$/,"")+" KB";return (n/1048576).toFixed(2).replace(/\.?0+$/,"")+" MB";}
function base(name){return String(name||"file").replace(/\.[^.]*$/,"").replace(/[^\w-]+/g,"-").replace(/^-+|-+$/g,"")||"file";}
function ext(mime){return mime==="image/png"?"png":mime==="image/webp"?"webp":"jpg";}
function loadScript(src){return new Promise(function(res,rej){var s=document.createElement("script");s.src=src;s.onload=res;s.onerror=function(){rej(new Error("Could not load a converter library. Check your connection and try again."))};document.head.appendChild(s);});}
function canvasBlob(canvas,mime,q){return new Promise(function(res,rej){canvas.toBlob(function(b){if(!b)rej(new Error("Conversion failed in this browser. Try a different format."));else if(b.type!==mime)rej(new Error("This browser cannot save "+ext(mime).toUpperCase()+" files. Try JPG or PNG instead."));else res(b);},mime,q);});}
function decodeImage(file){
  if(window.createImageBitmap){return createImageBitmap(file,{imageOrientation:"from-image"}).catch(function(){return decodeViaImg(file);});}
  return decodeViaImg(file);
}
function decodeViaImg(file){return new Promise(function(res,rej){var url=URL.createObjectURL(file);var img=new Image();img.onload=function(){res(img);};img.onerror=function(){URL.revokeObjectURL(url);rej(new Error("Your browser could not read that image. Try JPG, PNG, WebP, GIF or BMP."));};img.src=url;});}
function convertImageFile(file,mime,quality){
  return decodeImage(file).then(function(src){
    var w=src.width||src.naturalWidth,h=src.height||src.naturalHeight;
    if(!w||!h)throw new Error("That image has no readable dimensions.");
    var c=document.createElement("canvas");c.width=w;c.height=h;
    var x=c.getContext("2d");
    if(mime==="image/jpeg"){x.fillStyle="#ffffff";x.fillRect(0,0,w,h);}
    x.drawImage(src,0,0,w,h);
    if(src.close)src.close();
    return canvasBlob(c,mime,quality).then(function(blob){
      return {blob:blob,name:base(file.name)+"."+ext(mime),width:w,height:h,before:file.size,after:blob.size};
    });
  });
}
function ensurePdf(){if(window.pdfjsLib)return Promise.resolve();return loadScript(PDFJS).then(function(){window.pdfjsLib.GlobalWorkerOptions.workerSrc=PDFWORKER;});}
function ensureZip(){if(window.JSZip)return Promise.resolve();return loadScript(JSZIP);}
function convertPdfFile(file,scale,quality,onPage){
  return ensurePdf().then(function(){return file.arrayBuffer();}).then(function(buf){
    return window.pdfjsLib.getDocument({data:new Uint8Array(buf)}).promise;
  }).then(function(pdf){
    var out=[],chain=Promise.resolve();
    var step=function(i){
      return pdf.getPage(i).then(function(page){
        var vp=page.getViewport({scale:scale});
        var c=document.createElement("canvas");c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);
        var x=c.getContext("2d");x.fillStyle="#ffffff";x.fillRect(0,0,c.width,c.height);
        return page.render({canvasContext:x,viewport:vp}).promise.then(function(){
          return canvasBlob(c,"image/jpeg",quality);
        }).then(function(blob){
          var r={blob:blob,name:base(file.name)+"-page-"+i+".jpg",width:c.width,height:c.height,before:file.size,after:blob.size,page:i,pages:pdf.numPages};
          out.push(r);if(onPage)onPage(r);return r;
        });
      });
    };
    for(var i=1;i<=pdf.numPages;i++)(function(n){chain=chain.then(function(){return step(n);});})(i);
    return chain.then(function(){return out;});
  }).catch(function(e){
    if(e&&(e.name==="PasswordException"||/password/i.test(e.message||"")))throw new Error("That PDF is password-protected, so it cannot be converted here. Remove the password first, then try again.");
    if(e&&/invalid|corrupt|missing pdf/i.test(e.message||""))throw new Error("That file does not look like a valid PDF, or it is damaged. Try a different copy.");
    throw e;
  });
}
function downloadZip(items,zipName){
  return ensureZip().then(function(){
    var zip=new window.JSZip();
    items.forEach(function(r){zip.file(r.name,r.blob);});
    return zip.generateAsync({type:"blob"});
  }).then(function(blob){
    var a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=zipName;
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(function(){URL.revokeObjectURL(a.href);},4000);
  });
}
function init(root){
  function q(s){return root.querySelector(s);}
  var tabs=root.querySelectorAll(".conv-tab"),panels={image:q('[data-panel="image"]'),pdf:q('[data-panel="pdf"]')};
  function show(name){
    tabs.forEach(function(t){t.setAttribute("aria-selected",t.getAttribute("data-tab")===name?"true":"false");});
    Object.keys(panels).forEach(function(k){panels[k].hidden=k!==name;});
  }
  tabs.forEach(function(t){t.addEventListener("click",function(){show(t.getAttribute("data-tab"));});});
  show(root.getAttribute("data-default-tab")==="pdf"?"pdf":"image");

  function wire(kind){
    var panel=panels[kind],drop=panel.querySelector(".conv-drop"),input=panel.querySelector('input[type="file"]'),
        go=panel.querySelector(".conv-go"),msg=panel.querySelector(".conv-msg"),
        results=panel.querySelector(".conv-results"),zipBtn=panel.querySelector(".conv-zip"),
        files=[],items=[];
    function say(t,err){msg.textContent=t;msg.className="conv-msg"+(err?" err":"");}
    function setFiles(list){
      files=Array.prototype.slice.call(list||[]);
      items=[];results.innerHTML="";zipBtn.hidden=true;
      if(!files.length){go.disabled=true;return;}
      go.disabled=false;
      say(files.length===1?("Loaded "+files[0].name+" ("+fmt(files[0].size)+"). Press Convert."):("Loaded "+files.length+" files. Press Convert."));
    }
    input.addEventListener("change",function(){setFiles(input.files);});
    ["dragenter","dragover"].forEach(function(ev){drop.addEventListener(ev,function(e){e.preventDefault();drop.classList.add("over");});});
    ["dragleave","drop"].forEach(function(ev){drop.addEventListener(ev,function(e){e.preventDefault();drop.classList.remove("over");});});
    drop.addEventListener("drop",function(e){setFiles(e.dataTransfer&&e.dataTransfer.files);});
    function card(r,label){
      var url=URL.createObjectURL(r.blob);
      var d=document.createElement("div");d.className="conv-card";
      d.innerHTML='<img alt=""><div><p></p><a class="btn" download>Download</a></div>';
      d.querySelector("img").src=url;d.querySelector("img").alt="Preview of "+r.name;
      d.querySelector("p").textContent=label+" · "+r.width+" x "+r.height+" px · "+fmt(r.after);
      var a=d.querySelector("a");a.href=url;a.download=r.name;a.textContent="Download "+r.name.split(".").pop().toUpperCase();
      results.appendChild(d);
    }
    zipBtn.addEventListener("click",function(){
      if(items.length<2)return;
      say("Building ZIP…");
      downloadZip(items,kind==="pdf"?"pdf-pages-jpg.zip":"converted-images.zip")
        .then(function(){say("ZIP downloaded with "+items.length+" files.");})
        .catch(function(e){say(e.message,true);});
    });
    go.addEventListener("click",function(){
      if(!files.length)return;
      go.disabled=true;items=[];results.innerHTML="";zipBtn.hidden=true;
      var quality=(parseInt(panel.querySelector(".conv-quality").value,10)||90)/100;
      var chain=Promise.resolve(),done=0;
      if(kind==="image"){
        var mime=panel.querySelector(".conv-format").value;
        files.forEach(function(f){
          chain=chain.then(function(){
            say("Converting "+f.name+"…");
            return convertImageFile(f,mime,quality).then(function(r){
              items.push(r);done++;
              card(r,f.name+" ("+fmt(r.before)+") → "+r.name);
            }).catch(function(e){say(f.name+": "+e.message,true);});
          });
        });
      }else{
        var scale=parseFloat(panel.querySelector(".conv-scale").value)||2;
        files.forEach(function(f){
          chain=chain.then(function(){
            say("Reading "+f.name+"…");
            return convertPdfFile(f,scale,quality,function(r){
              items.push(r);card(r,"Page "+r.page+" of "+r.pages+" · "+r.name);
              say("Converted page "+r.page+" of "+r.pages+"…");
            }).then(function(){done++;}).catch(function(e){say(f.name+": "+e.message,true);});
          });
        });
      }
      chain.then(function(){
        go.disabled=false;
        if(items.length){
          say("Done. "+items.length+" file"+(items.length>1?"s":"")+" ready to download. Nothing was uploaded.");
          if(items.length>1)zipBtn.hidden=false;
        }else if(done===0){/* error already shown */}
      });
    });
    var qv=panel.querySelector(".conv-quality"),ql=panel.querySelector(".conv-qval");
    if(qv&&ql)qv.addEventListener("input",function(){ql.textContent=qv.value;});
  }
  wire("image");wire("pdf");
}
document.querySelectorAll("[data-converter]").forEach(init);
window.RankForgeConverter={convertImageFile:convertImageFile,convertPdfFile:convertPdfFile,formatBytes:fmt};
})();
