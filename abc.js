console.log("This is abc.js")

function outout(x){
    console.log("the output of last operation is ", x)
}

function calculate(a,b,op,x){
    let res=0
    if(op=="+"){
        res=a+b
    }
    else if(op=="-"){
        res=a-b
    }
    else if(op=="*"){
        res=a*b
    }
    else if(op=="/"){
        res=a/b
    }
    x(res)
}
// calculate(2,4,"+", outout)
// calculate(2,4,"-", outout)
// calculate(2,4,"*", outout)
// calculate(2,4,"/", outout)

let abc = "saurabh"
// console.log(abc.split('').reverse().join(''), abc.split('').reverse())

// const fibseq = (n) => {
//     if
// }

function fibseq(n){
    if(n==1){
        return 1
    }
    if(n==2){
        return 1,2
    }
    let seq = [0,1]
    for(let i = 2;i<n;i++){
        seq[i]=seq[i-1]+seq[i-2];
    }
    return seq;
}

// console.log(fibseq(10))

let arr = [23,35,2,5,5,"532",25]
let b = arr.filter((cur)=> typeof cur == "number")
// console.log(b)
// console.log(Math.max(...b))

function search(text){
    console.log("Searaching for",text)
}

function debouncedsearch(fn, timer){
    let time;

    return function(arg){
        clearTimeout(time)

        time = setTimeout(()=>{
        fn(arg)
        },timer);
        
    }
}

let sr = debouncedsearch(search, 500)
sr("fjiengie")
sr("fde")
sr("geh")
sr("gbe")
sr("hehe")